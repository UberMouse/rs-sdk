// knight-coins: the coin target is a parameter, checked against banked plus carried coins.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import defaultPlan, { knightCoins } from '../../plans/knight-coins';

const view = (o: { bank?: number; coins?: number; food?: number; x?: number }): PlanView =>
    ({
        floor: 0,
        state: { player: { worldX: o.x ?? 2659, worldZ: 3308, combatLevel: 100 }, inventory: [] },
        inv: (n: unknown) => (n === 'Coins' ? (o.coins ?? 0) : n instanceof RegExp ? (o.food ?? 0) : 0),
        bank: (n: string) => (n === 'Coins' && o.bank !== undefined ? o.bank : undefined),
        runs: () => 0,
    }) as unknown as PlanView;
const names = (p: ReturnType<typeof knightCoins>, v: PlanView) =>
    p.phases.filter(ph => !ph.when || ph.when(v)).map(ph => ph.name);
const thieving = (p: ReturnType<typeof knightCoins>) => p.phases.find(ph => ph.task.name === 'thieving')!;

/** No food, standing at (x, z). */
const at = (x: number, z: number) =>
    ({ ...view({ food: 0, x }), state: { player: { worldX: x, worldZ: z }, inventory: [] } }) as unknown as PlanView;

describe('knight-coins target', () => {
    const plan = knightCoins(190_000);
    test("the default export is the fresh route's 360k", () => {
        expect(defaultPlan.until!(view({ bank: 360_000 }))).toBe(true);
        expect(defaultPlan.until!(view({ bank: 359_999 }))).toBe(false);
    });
    test('before the bank has been seen it is opened, so banked coins count before any thieving', () => {
        expect(names(plan, view({ food: 5 }))[0]).toBe('check-bank');
        expect(names(plan, view({ bank: 0, food: 5 }))).not.toContain('check-bank');
    });
    test('from Seers or Catherby it walks to Ardougne; only Karamja sails', () => {
        expect(names(plan, at(2721, 3490))).toEqual(['to-ardougne']);
        expect(names(plan, at(2809, 3441))).toEqual(['to-ardougne']);
        expect(names(plan, at(2954, 3147))).toEqual(['sail-to-ardougne']);
    });
    test('until reads only banked coins', () => {
        expect(plan.until!(view({ bank: 189_999, coins: 50_000 }))).toBe(false);
        expect(plan.until!(view({ bank: 190_000 }))).toBe(true);
        expect(plan.until!(view({}))).toBe(false);
    });
    test('thieving runs while banked plus carried is under target, and its until ends it at target', () => {
        const t = thieving(plan);
        expect(names(plan, view({ bank: 100_000, coins: 50_000, food: 5 }))).toEqual(['thieving']);
        expect(t.until!(view({ bank: 100_000, coins: 89_999, food: 5 }))).toBe(false);
        expect(t.until!(view({ bank: 100_000, coins: 90_000, food: 5 }))).toBe(true);
        expect(t.until!(view({ bank: 0, coins: 0, food: 0 }))).toBe(true);
    });
    test('at target with the coins still carried, the bank phase runs and thieving does not', () => {
        const v = view({ bank: 100_000, coins: 90_000, food: 5 });
        expect(names(plan, v)).toEqual(['bank-coins']);
        expect(plan.until!(v)).toBe(false);
    });
    test('restock still runs when food is out and under target', () => {
        expect(names(plan, view({ bank: 10, coins: 100, food: 0 }))).toContain('restock');
    });
});

describe('knight-coins: whatever fish the bank holds', () => {
    test('restock runs on any of them and takes the weakest first, leaving the strong ones for the fights', () => {
        const restock = defaultPlan.phases.find(p => p.name === 'restock')!;
        const v = {
            ...view({ food: 0 }),
            bank: (n: string) => (n === 'Shark' ? 50 : 0),
            questDone: () => true,
        } as unknown as PlanView;
        expect(restock.when!(v)).toBe(true);
        const params = typeof restock.params === 'function' ? restock.params(v) : restock.params;
        const take = (params as { withdraw: { item: string; fillTo: { count: number } }[] }).withdraw;
        expect(take.map(w => w.item)).toEqual(['Kebab', 'Trout', 'Salmon', 'Tuna', 'Lobster', 'Swordfish', 'Shark']);
        expect(take[0]!.fillTo.count).toBe(27);
    });
});
