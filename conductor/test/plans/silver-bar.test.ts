// The silver-bar plan: coins from the bank, and the shared shelf's one bar waited for.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/silver-bar';

function view({
    coins = 1_000,
    free = 20,
    bar = 0,
    banked = 320_000,
    buys = 0,
    bread = 10,
    looks = 0,
    death = false,
    held = {} as Record<string, number>,
    stored = {} as Record<string, number>,
    failed = '',
    robbed = false,
} = {}): PlanView {
    return {
        coins,
        free,
        inv: (item: string) => held[item] ?? (item === 'Silver bar' ? bar : 0),
        bank: (item: string) => ({ Coins: banked, Bread: bread, ...stored })[item] ?? 0,
        questDone: () => death,
        worn: () => 0,
        robbed: () => robbed,
        lastFailed: (name: string) => name === failed,
        runs: (name: string) => ({ buy: buys, bread: looks })[name] ?? 0,
    } as unknown as PlanView;
}
const picked = (v: PlanView) => plan.phases.find(p => p.when?.(v) ?? true)?.name;

describe('silver-bar', () => {
    test('fetches coins when the route has banked them all, and with no pack room', () => {
        expect(picked(view({ coins: 0 }))).toBe('coins');
        expect(picked(view({ free: 0 }))).toBe('coins');
    });

    test('waits at the counter for a bar that comes back in 1,000 ticks, and again if another player took it', () => {
        expect(picked(view())).toBe('buy');
        expect(picked(view({ buys: 1 }))).toBe('buy');
        const buy = plan.phases.find(p => p.name === 'buy')!;
        expect(buy.params).toMatchObject({ patience: 1_050 });
        expect(buy.onFail).toBe('retry');
        expect(plan.until?.(view({ bar: 1 }))).toBe(true);
        expect(plan.until?.(view())).toBe(false);
    });

    test("Death Plateau's ten bread are bought first, in one look, for what is short", () => {
        expect(picked(view({ bread: 0 }))).toBe('bread');
        const params = plan.phases.find(p => p.name === 'bread')!.params as (v: PlanView) => unknown;
        expect(params(view({ bread: 1 }))).toMatchObject({ buy: [{ item: 'Bread', count: 9, minCount: 0 }] });
        // a short stall is not asked again, and never holds up the bar
        expect(picked(view({ bread: 0, looks: 1 }))).toBe('buy');
        // the Baker calls the guards on who stole from him
        expect(picked(view({ bread: 0, robbed: true }))).toBe('buy');
    });

    test('coins that cover the bar alone are topped up while the bread is wanted', () => {
        expect(picked(view({ bread: 0, coins: 399 }))).toBe('coins');
        expect(picked(view({ bread: 9, coins: 220 }))).toBe('bread');
        expect(picked(view({ bread: 0, coins: 399, looks: 1 }))).toBe('buy');
    });

    test('no bread for a quest that is done, without the coins for it, or with no room', () => {
        expect(picked(view({ bread: 0, death: true }))).toBe('buy');
        expect(picked(view({ bread: 0, coins: 399, banked: 0 }))).toBe('buy');
        expect(picked(view({ bread: 0, free: 10 }))).toBe('buy');
    });

    test('with the mould it goes on to the sickle, cast at the furnace nearby', () => {
        const mould = { 'Sickle mould': 1 };
        // the bank's mould comes along with the coins
        expect(picked(view({ stored: mould }))).toBe('coins');
        expect(picked(view({ held: mould }))).toBe('buy');
        expect(picked(view({ held: mould, bar: 1 }))).toBe('cast-sickle');
        expect(plan.until?.(view({ held: mould, bar: 1 }))).toBe(false);
        expect(plan.until?.(view({ held: { ...mould, 'Silver sickle': 1 } }))).toBe(true);
        // a cast that will not go leaves the bar to the quest's plan
        expect(plan.until?.(view({ held: mould, bar: 1, failed: 'cast-sickle' }))).toBe(true);
    });
});
