// food-stock: the cooked-fish count is a parameter, checked against the bank.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import defaultPlan, { foodStock } from '../../plans/food-stock';
import slayerFood, { slayerKebabs } from '../../plans/slayer-food';

const view = (o: {
    shark?: number;
    sword?: number;
    bank?: Record<string, number>;
    cooking?: number;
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
        level: () => o.cooking ?? 99,
        inv: count,
        questDone: () => true,
        bank: (n: string) => (n === 'Shark' ? (o.shark ?? 0) : n === 'Swordfish' ? (o.sword ?? 0) : (o.bank?.[n] ?? 0)),
        runs: (n: string) => o.runs?.[n] ?? 0,
        within: () => true,
        full: false,
    } as unknown as PlanView;
};
const names = (p: ReturnType<typeof foodStock>, v: PlanView) =>
    p.phases.filter(ph => !ph.when || ph.when(v)).map(ph => ph.name);

describe('food-stock', () => {
    const plan = foodStock(3000);
    test('default is 2,800 HP of any fish', () => {
        expect(defaultPlan.until!(view({ sword: 100, bank: { Tuna: 139 } }))).toBe(false);
        expect(defaultPlan.until!(view({ sword: 100, bank: { Tuna: 140 } }))).toBe(true);
    });
    test('until counts the HP banked and needs the pack emptied of cooked fish', () => {
        expect(plan.until!(view({ shark: 149, bank: { Tuna: 1 } }))).toBe(false);
        expect(plan.until!(view({ shark: 150 }))).toBe(true);
        expect(plan.until!(view({ shark: 150, inv: { Tuna: 3 } }))).toBe(false);
        expect(plan.until!(view({}))).toBe(false);
    });
    test('raw fish the bank holds is taken out to cook before any is caught', () => {
        const done = { prep: 1 };
        const bank = { 'Raw tuna': 72 };
        expect(names(plan, view({ runs: done, bank, inv: { Harpoon: 1 } }))).toEqual(['raw', 'fishing']);
        expect(names(plan, view({ runs: done, bank, cooking: 20, inv: { Harpoon: 1 } }))).toEqual(['fishing']);
        expect(names(plan, view({ runs: done, bank, shark: 200, inv: { Harpoon: 1 } }))).toEqual(['fishing']);
    });
    test('only raw fish the level cooks is withdrawn', () => {
        const raw = plan.phases.find(p => p.name === 'raw')!;
        const v = view({ cooking: 60, bank: { 'Raw shark': 40, 'Raw tuna': 10 } });
        const params = (raw.params as (v: PlanView) => { withdraw: { item: string }[] })(v);
        const items = params.withdraw.map(w => w.item);
        expect(items).toContain('Raw tuna');
        expect(items).not.toContain('Raw shark');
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

const slayerView = (tuna: number, kebabs = 0) =>
    ({
        ...view({ bank: { Tuna: tuna, Trout: 31, Kebab: kebabs } }),
        state: { player: { combatLevel: 100 }, skills: [] },
        level: () => 1,
    }) as unknown as PlanView;

describe('slayer-food', () => {
    test('buys kebabs for the HP the banked fish do not heal', () => {
        expect(slayerFood.until!(slayerView(700))).toBe(true);
        // the block's 6,274 HP less 300 Tuna and 31 Trout (3,217) is 284 kebabs at 10.8
        expect(slayerKebabs(slayerView(300))).toBe(284);
        expect(slayerFood.until!(slayerView(300, 283))).toBe(false);
        expect(slayerFood.until!(slayerView(300, 284))).toBe(true);
    });
});
