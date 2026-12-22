// The yew longbow plan: which phase the pack and bank call for, and when it ends.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan, { yewAlch } from '../../plans/yew-alch';

interface Opts {
    bows?: number;
    unstrung?: number;
    logs?: number;
    strings?: number;
    natures?: number;
    coins?: number;
    bank?: Record<string, number>;
    free?: number;
    staff?: boolean;
    level?: number;
    /** At the Seers bank; else at the trees. */
    atBank?: boolean;
}
const held = (id: number, n: number) => Array.from({ length: n }, () => ({ id, name: '', count: 1 }));
const view = ({
    bows = 0,
    unstrung = 0,
    logs = 0,
    strings = 0,
    natures = 100,
    coins = 0,
    bank = {},
    free = 10,
    staff = true,
    level = 70,
    atBank = true,
}: Opts): PlanView => {
    const names: Record<string, number> = { 'Yew logs': logs, 'Bow string': strings, 'Nature rune': natures };
    return {
        state: {
            inventory: [...held(855, bows), ...held(66, unstrung)],
            equipment: staff ? [{ name: 'Staff of fire' }] : [],
        },
        inv: (n: string) => names[n] ?? 0,
        bank: (n: string) => bank[n],
        coins,
        free,
        full: free === 0,
        level: () => level,
        within: () => atBank,
    } as unknown as PlanView;
};
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const params = (name: string, v: PlanView) =>
    (plan.phases.find(p => p.name === name)!.params as (v: PlanView) => Record<string, unknown>)(v);

describe('yew-alch: the trip', () => {
    test('an unworn staff is put on first', () => expect(first(view({ staff: false }))).toBe('wear-staff'));
    test('with no strings held it banks', () => expect(first(view({}))).toBe('bank'));
    test('with more strings than bows and logs it chops', () =>
        expect(first(view({ strings: 10, logs: 3 }))).toBe('chop'));
    test('logs matching the strings are cut, without standing stringing', () => {
        const v = view({ strings: 10, logs: 10 });
        expect(first(v)).toBe('cut');
        expect(params('cut', v).string).toBe(false);
    });
    test('a full pack is cut and strung standing, to free the string slots', () => {
        const v = view({ strings: 10, logs: 4, free: 0 });
        expect(first(v)).toBe('cut');
        expect(params('cut', v).string).toBe(true);
    });
    test('a full pack of unstrung bows and strings is strung', () =>
        expect(first(view({ strings: 10, unstrung: 4, free: 0 }))).toBe('string'));
    test('a trip over at the trees walks to the bank, stringing and alching on the way', () => {
        expect(first(view({ bows: 5, unstrung: 3, strings: 3, atBank: false }))).toBe('to-bank');
    });
    test('at the bank, the bows over the few kept for the walk back are alched', () => {
        const v = view({ bows: 10 });
        expect(first(v)).toBe('alch-excess');
        expect(params('alch-excess', v).count).toBe(6);
    });
    test('with few bows it banks, taking strings that leave slots for logs and every nature rune', () => {
        const v = view({ bows: 3 });
        expect(first(v)).toBe('bank');
        expect(params('bank', v).withdraw).toEqual([
            { item: 'Bow string', count: 16, upTo: true },
            { item: 'Nature rune', count: 1_000_000, upTo: true },
        ]);
    });
    test('out of strings everywhere, the bows left are alched', () =>
        expect(first(view({ bows: 3, bank: { 'Bow string': 0 } }))).toBe('alch-rest'));
});

describe('yew-alch: the end', () => {
    test('at the level', () => expect(plan.until!(view({ level: 99 }))).toBe(true));
    test('at the coin target, pack and bank together', () => {
        const target = yewAlch({ coins: 1000 });
        expect(target.until!(view({ coins: 600, bank: { Coins: 399 } }))).toBe(false);
        expect(target.until!(view({ coins: 600, bank: { Coins: 400 } }))).toBe(true);
    });
    test('out of strings with no bow left, the plan fails rather than ends done', () => {
        const holds = plan.requires!['Bow strings held or banked, or bows left to alch']!;
        const out = view({ bank: { 'Bow string': 0 } });
        expect(plan.until!(out)).toBe(false);
        expect(holds(out)).toBe(false);
        expect(holds(view({ bows: 1, bank: { 'Bow string': 0 } }))).toBe(true);
        expect(holds(view({ strings: 1, bank: { 'Bow string': 0 } }))).toBe(true);
        expect(holds(view({ logs: 1, bank: { 'Bow string': 0 } }))).toBe(true);
    });
    test('out of nature runes, the plan fails rather than ends done', () => {
        const holds = plan.requires!['Nature runes held or banked']!;
        const out = view({ natures: 0, bank: { 'Nature rune': 0 } });
        expect(plan.until!(out)).toBe(false);
        expect(holds(out)).toBe(false);
        expect(holds(view({ natures: 1, bank: { 'Nature rune': 0 } }))).toBe(true);
        expect(holds(view({ natures: 0, bank: { 'Nature rune': 5 } }))).toBe(true);
    });
    test('not while the bank is unseen', () => {
        const unseen = view({ natures: 0 });
        for (const holds of Object.values(plan.requires!).slice(-2)) expect(holds(unseen)).toBe(true);
    });
});
