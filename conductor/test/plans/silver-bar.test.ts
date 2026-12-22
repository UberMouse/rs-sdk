// The silver-bar plan: coins from the bank, one buy a look, and a wait for the shared shelf's one bar.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/silver-bar';

function view({ coins = 1_000, free = 20, bar = 0, banked = 320_000, buys = 0, waits = 0 } = {}): PlanView {
    return {
        coins,
        free,
        inv: () => bar,
        bank: (item: string) => (item === 'Coins' ? banked : 0),
        runs: (name: string) => (name === 'buy' ? buys : name === 'restock' ? waits : 0),
    } as unknown as PlanView;
}
const picked = (v: PlanView) => plan.phases.find(p => p.when?.(v) ?? true)?.name;

describe('silver-bar', () => {
    test('fetches coins when the route has banked them all, and with no pack room', () => {
        expect(picked(view({ coins: 0 }))).toBe('coins');
        expect(picked(view({ free: 0 }))).toBe('coins');
    });

    test('looks at the shelf, waits, and looks again until the bar is held', () => {
        expect(picked(view())).toBe('buy');
        expect(picked(view({ buys: 1 }))).toBe('restock');
        expect(picked(view({ buys: 1, waits: 1 }))).toBe('buy');
        expect(plan.until?.(view({ bar: 1 }))).toBe(true);
        expect(plan.until?.(view())).toBe(false);
    });

    test('neither the look nor the wait counts as a stall', () => {
        expect(plan.phases.filter(p => p.follows).map(p => p.name)).toEqual(['buy', 'restock']);
    });
});
