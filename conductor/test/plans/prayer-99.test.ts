// prayer-99: one plan, flicked or not, training whichever melee skill is short of 99.
import { foodOf } from '../../lib/food';
import { describe, expect, test } from 'bun:test';
import { type Intent, toWield } from '../../lib/intents';
import type { PlanView } from '../../lib/plan';
import plan, { makePrayer99 } from '../../plans/prayer-99';

const view = (levels: Record<string, number>): PlanView =>
    ({
        state: {
            player: { worldX: 2898, worldZ: 9766, hp: 60, maxHp: 99, combat: { inCombat: false } },
            equipment: [],
            prayers: { prayerPoints: 60, prayerLevel: 89, activePrayers: [] },
        },
        hp: { current: 60, max: 99 },
        level: (s: string) => levels[s] ?? 99,
        inv: () => 10,
        worn: () => 0,
    }) as unknown as PlanView;
const paramsOf = (p: (typeof plan.phases)[number]) => {
    const v = {
        ...view({}),
        held: (n: string) => (n === 'Dragon dagger' ? 1 : 0),
        bank: () => 0,
        questDone: () => true,
    };
    return (typeof p.params === 'function' ? p.params(v as unknown as PlanView) : p.params) ?? {};
};
const fights = (v: PlanView) => plan.phases.filter(p => p.name.startsWith('fight-') && p.when!(v)).map(p => p.name);

describe('prayer-99', () => {
    test('trains Strength, then Attack, then Defence, which carries on once all are 99', () => {
        expect(fights(view({ Prayer: 50, Strength: 90, Attack: 80 }))).toEqual(['fight-strength']);
        expect(fights(view({ Prayer: 50, Attack: 80 }))).toEqual(['fight-attack']);
        expect(fights(view({ Prayer: 50 }))).toEqual(['fight-defence']);
    });

    test('flicks no prayer by default; the flicked variant does and needs Protect from Melee', () => {
        for (const p of plan.phases) expect(paramsOf(p)).not.toHaveProperty('flick');
        expect(Object.keys(plan.requires!)).not.toContain('Prayer 43+ (Protect from Melee)');
        const flicked = makePrayer99({ flick: true });
        expect(paramsOf(flicked.phases[0]!)).toHaveProperty('flick', 'Protect from Melee');
        expect(Object.keys(flicked.requires!)).toContain('Prayer 43+ (Protect from Melee)');
    });
});

const carried = (n: string) => (['Dragon dagger', 'Rune scimitar'].includes(n) ? 1 : 0);
describe('prayer-99: the weapon', () => {
    test('fights with the Dragon weapon held, its special on', () => {
        const fight = plan.phases.find(p => p.name === 'fight-strength')!;
        expect(paramsOf(fight)).toMatchObject({
            weapon: { best: 'weapon', where: { hands: 1 }, by: { against: 'babybluedragon' } },
            special: true,
        });
        const { weapon } = paramsOf(fight) as { weapon: Intent };
        expect(toWield(weapon, { level: () => 85, questDone: () => true, held: carried })).toBe('Dragon dagger');
    });
});

describe('prayer-99: whatever fish the bank holds', () => {
    test('the restock takes the strongest first, and any of them counts as food', () => {
        const restock = plan.phases.find(p => p.name === 'restock')!;
        const v = { ...view({ Prayer: 50 }), bank: () => 100, questDone: () => true } as unknown as PlanView;
        const params = typeof restock.params === 'function' ? restock.params(v) : restock.params;
        expect((params as { withdraw: object[] }).withdraw[0]).toMatchObject({ fill: foodOf() });
        const tuna = { ...view({ Prayer: 50 }), inv: (n: string) => (n === 'Tuna' || n === 'Dusty key' ? 10 : 0) };
        expect(fights(tuna as unknown as PlanView)).toEqual(['fight-defence']);
    });
});
