import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/entrana-buckets';

interface Opts {
    held?: number;
    banked?: number | undefined;
    coins?: number;
    free?: number;
    seen?: boolean;
    tinderboxes?: number;
    asked?: boolean;
}
const view = ({
    held = 0,
    banked = 0,
    coins = 100,
    free = 20,
    seen = true,
    tinderboxes = 1,
    asked = false,
}: Opts): PlanView =>
    ({
        inv: (n: string) => (n === 'Coins' ? coins : n === 'Bucket' ? held : 0),
        bank: (n: string) => (!seen ? undefined : n === 'Bucket' ? banked : n === 'Tinderbox' ? tinderboxes : 0),
        free,
        timesDone: () => Number(asked),
    }) as unknown as PlanView;
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const buy = (v: PlanView) => {
    const p = plan.phases.find(x => x.name === 'buy')!.params;
    return (typeof p === 'function' ? p(v) : p) as { buy: { item: string; count: number }[] };
};
const items = (v: PlanView) => buy(v).buy.map(b => b.item);

describe('entrana-buckets', () => {
    test('looks in the bank first', () => expect(first(view({ seen: false }))).toBe('bank'));
    test('buys up to ten, what is banked counted', () => {
        expect(first(view({ banked: 1 }))).toBe('buy');
        expect(buy(view({ banked: 1 })).buy[0]!.count).toBe(9);
    });
    test('buys a spare Tinderbox beside the only one, and never runs for that alone', () => {
        expect(items(view({ tinderboxes: 1 }))).toEqual(['Bucket', 'Tinderbox']);
        expect(items(view({ tinderboxes: 2 }))).toEqual(['Bucket']);
        expect(plan.until!(view({ banked: 8, tinderboxes: 0 }))).toBe(true);
    });
    test('a bare shelf is asked once: what it had is banked, and the plan has nothing left to do', () => {
        expect(buy(view({ banked: 1 })).buy[0]).toMatchObject({ minCount: 0 });
        expect(first(view({ banked: 1, held: 3, asked: true }))).toBe('stash');
        for (const coins of [0, 100]) expect(first(view({ banked: 1, asked: true, coins }))).toBeUndefined();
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
