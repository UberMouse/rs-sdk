// food-stock: the cooked-fish count is a parameter, checked against the bank.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import defaultPlan, { foodStock } from '../../plans/food-stock';

const view = (o: {
    shark?: number;
    sword?: number;
    inv?: Record<string, number>;
    runs?: Record<string, number>;
}): PlanView => {
    const inv = o.inv ?? {};
    const count = (n: string | RegExp) =>
        Object.entries(inv).reduce(
            (s, [k, c]) => s + (typeof n === 'string' ? (k === n ? c : 0) : n.test(k) ? c : 0),
            0,
        );
    return {
        floor: 0,
        state: { player: { worldX: 2815, worldZ: 3441, combatLevel: 100 } },
        level: () => 99,
        inv: count,
        bank: (n: string) => (n === 'Shark' ? o.shark : n === 'Swordfish' ? o.sword : undefined),
        runs: (n: string) => o.runs?.[n] ?? 0,
        within: () => true,
        full: false,
    } as unknown as PlanView;
};
const names = (p: ReturnType<typeof foodStock>, v: PlanView) =>
    p.phases.filter(ph => !ph.when || ph.when(v)).map(ph => ph.name);

describe('food-stock', () => {
    const plan = foodStock(300);
    test('default is 600', () => {
        expect(defaultPlan.until!(view({ shark: 300, sword: 299 }))).toBe(false);
        expect(defaultPlan.until!(view({ shark: 300, sword: 300 }))).toBe(true);
    });
    test('until counts banked sharks plus swordfish and needs the pack emptied of cooked fish', () => {
        expect(plan.until!(view({ shark: 200, sword: 99 }))).toBe(false);
        expect(plan.until!(view({ shark: 200, sword: 100 }))).toBe(true);
        expect(plan.until!(view({ shark: 300, inv: { Shark: 3 } }))).toBe(false);
        expect(plan.until!(view({}))).toBe(false);
    });
    test('phase choice: cook raw, bank cooked, else fish', () => {
        const done = { prep: 1 };
        expect(names(plan, view({ runs: done, inv: { Harpoon: 1, 'Raw shark': 20 } }))).toEqual([
            'cook-shark',
            'fishing',
        ]);
        expect(names(plan, view({ runs: done, inv: { Harpoon: 1, Shark: 20 } }))).toEqual(['bank-cooked', 'fishing']);
        expect(names(plan, view({ runs: done, inv: { Harpoon: 1 } }))).toEqual(['fishing']);
        expect(names(plan, view({ runs: done, inv: { Harpoon: 1, Shark: 5, 'Raw shark': 5 } }))).toEqual([
            'cook-shark',
            'fishing',
        ]);
    });
    test('first run banks to get the harpoon, then buys one if the bank had none', () => {
        expect(names(plan, view({}))).toContain('prep');
        expect(names(plan, view({ runs: { prep: 1 }, inv: { Coins: 500 } }))).toContain('buy-harpoon');
    });
});
