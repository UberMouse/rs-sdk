// The teleport Runecraft plan: which phase runs for a state.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/body-runecraft';

const PICK = 'Rune pickaxe';
const RUNES = { 'Law rune': 9, 'Water rune': 9, 'Air rune': 9 };
const view = (inv: Record<string, number>, runecraft = 60, worn = [PICK], runs = 1) =>
    ({
        inv: (n: string) => inv[n] ?? 0,
        held: (n: string) => (inv[n] ?? 0) + (worn.includes(n) ? 1 : 0),
        worn: (n: string) => (worn.includes(n) ? 1 : 0),
        level: () => runecraft,
        runs: () => runs,
        state: {
            inventory: Object.keys(inv)
                .filter(name => inv[name]! > 0)
                .map(name => ({ name })),
            skills: [{ name: 'Runecraft', experience: 1234 }],
        },
    }) as unknown as PlanView;
/** What the bank phase withdraws plainly: a bank without it fails the plan. */
const mustHave = (v: PlanView) => {
    const params = plan.phases.find(p => p.name === 'bank')!.params as (v: PlanView) => {
        withdraw: { item: string; upTo?: boolean }[];
    };
    return params(v)
        .withdraw.filter(w => !w.upTo)
        .map(w => w.item);
};
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;

describe('body-runecraft', () => {
    test('from level 1 it banks for both talismans, wears the pickaxe and starts on air runes', () => {
        expect(first(view({}, 1, []))).toBe('bank');
        expect(first(view({ ...RUNES, 'Body talisman': 1 }, 1))).toBe('bank');
        const both = { ...RUNES, 'Body talisman': 1, 'Air talisman': 1 };
        expect(first(view({ ...both, [PICK]: 1 }, 1, []))).toBe('wear-pickaxe');
        expect(first(view(both, 1))).toBe('air');
    });

    test('from level 20 it drops the air talisman and binds body runes', () => {
        expect(first(view({ ...RUNES, 'Body talisman': 1, 'Air talisman': 1 }, 20))).toBe('drop-air-talisman');
        expect(first(view({ ...RUNES, 'Body talisman': 1 }, 20))).toBe('body');
    });

    test('an Air talisman brought in at level 20+ is banked, never dropped', () => {
        const brought = { ...RUNES, 'Body talisman': 1, 'Air talisman': 1 };
        expect(first(view(brought, 60, [PICK], 0))).toBe('bank');
        expect(first(view({ ...brought, 'Rune essence': 9 }, 60, [PICK], 0))).toBe('body');
    });

    test('a spare pickaxe in the pack does not hold the plan up', () => {
        expect(first(view({ ...RUNES, 'Body talisman': 1, [PICK]: 1 }))).toBe('body');
        expect(mustHave(view({ ...RUNES }))).toEqual(['Body talisman']);
    });

    test('the bank phase must find whatever a trip lacks', () => {
        const everything = [PICK, 'Air talisman', 'Body talisman', 'Water rune', 'Air rune', 'Law rune'];
        expect(mustHave(view({}, 1, [])).sort()).toEqual(everything.sort());
    });

    test('the weapon the pickaxe replaced is banked before the loop, not with essence held', () => {
        const loop = { ...RUNES, 'Body talisman': 1, 'Mithril scimitar': 1 };
        expect(first(view(loop))).toBe('bank');
        expect(first(view({ ...loop, 'Rune essence': 23 }))).toBe('body');
        const params = plan.phases.find(p => p.name === 'bank')!.params as (v: PlanView) => {
            depositAllExcept: string[];
        };
        expect(params(view(loop)).depositAllExcept).not.toContain('Mithril scimitar');
    });

    test('its progress is the Runecraft XP, so teleport trips are not a stall', () => {
        expect(plan.progress!(view({}))).toBe(1234);
    });

    test('runes short of a trip send it to the bank, but not with essence held', () => {
        const short = { ...RUNES, 'Law rune': 2, 'Body talisman': 1 };
        expect(first(view(short))).toBe('bank');
        expect(first(view({ ...short, 'Rune essence': 24 }))).toBe('body');
    });
});
