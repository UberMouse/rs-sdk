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

describe('knight-coins target', () => {
    const plan = knightCoins(190_000);
    test('the default export keeps the 100k goal', () => {
        expect(defaultPlan.until!(view({ bank: 100_000 }))).toBe(true);
        expect(defaultPlan.until!(view({ bank: 99_999 }))).toBe(false);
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
