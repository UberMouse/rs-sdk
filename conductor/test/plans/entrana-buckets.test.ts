import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/entrana-buckets';

interface Opts {
    held?: number;
    banked?: number | undefined;
    coins?: number;
    free?: number;
    seen?: boolean;
}
const view = ({ held = 0, banked = 0, coins = 100, free = 20, seen = true }: Opts): PlanView =>
    ({
        inv: (n: string) => (n === 'Coins' ? coins : n === 'Bucket' ? held : 0),
        bank: (n: string) => (!seen ? undefined : n === 'Bucket' ? banked : 0),
        free,
    }) as unknown as PlanView;
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const buy = (v: PlanView) => {
    const p = plan.phases.find(x => x.name === 'buy')!.params;
    return (typeof p === 'function' ? p(v) : p) as { buy: { count: number }[] };
};

describe('entrana-buckets', () => {
    test('looks in the bank first', () => expect(first(view({ seen: false }))).toBe('bank'));
    test('buys up to ten, what is banked counted', () => {
        expect(first(view({ banked: 1 }))).toBe('buy');
        expect(buy(view({ banked: 1 })).buy[0]!.count).toBe(9);
    });
    test('banks first without coins or pack room', () => {
        expect(first(view({ coins: 0 }))).toBe('bank');
        expect(first(view({ free: 3 }))).toBe('bank');
    });
    test('banks what it bought, and ends then', () => {
        expect(first(view({ held: 10 }))).toBe('stash');
        expect(plan.until!(view({ held: 10 }))).toBe(false);
        expect(plan.until!(view({ banked: 8 }))).toBe(true);
    });
});
