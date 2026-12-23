// The stock plans (plans/lib/stock.ts): what ends the buying of an item, by how each purchase of it ended.
import { expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { stockPlan } from '../../plans/lib/stock';
import { defineTask, type Outcome } from '../../lib/task';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const AT = { x: 3222, z: 3218 };
const want = (item: string) => ({ item, count: () => 5, npc: 'Aemad', at: AT, stock: 5, price: 10 });
const plan = stockPlan('test-stock', 'a Rope and wool stock', [want('Rope'), want('Ball of wool')]);

/** The purchases made when Rope's runs end with `outcomes` in turn, the last repeating, and the wool's shelf is empty. */
async function bought(...outcomes: Outcome[]) {
    let run = 0;
    const shopOf = (name: string) =>
        defineTask({
            name: 'shop',
            description: 'a scripted purchase that changes nothing',
            params: z.object({}),
            outcomes: { 'sold-out': 'x', unstocked: 'x', overstocked: 'x', 'pack-full': 'x', 'status-at-risk': 'x' },
            steps: [
                {
                    name: 'buy',
                    when: () => true,
                    run: () =>
                        name === 'buy-rope' ? outcomes[Math.min(run++, outcomes.length - 1)] : { done: 'none there' },
                },
            ],
        });
    const phases = plan.phases.map(p => (p.task.name === 'shop' ? { ...p, task: shopOf(p.name), params: {} } : p));
    const start = world().player({ at: AT }).inv('Coins', 1_000).build();
    const { result } = await simulatePlan({ ...plan, phases }, { timeline: [start], bank: new Map([['Coins', 0]]) });
    const visits = result.phases.filter(p => p.task === 'shop').map(p => [p.phase, p.runs]);
    return [result.status, Object.fromEntries(visits)];
}

test('a purchase that failed on the way is made again, and the shelf looked at is done with', async () => {
    expect(await bought({ fail: 'no way there' }, { done: 'none there' })).toEqual([
        'done',
        { 'buy-rope': 2, 'buy-ball-of-wool': 1 },
    ]);
});

test('a short or an empty shelf is one visit, however the shop reports it', async () => {
    const shelf: Outcome[] = [
        { done: 'all 1 trades made; short: Rope 2/5' },
        { fail: 'sold out', code: 'sold-out' },
        { fail: 'only what players sold', code: 'unstocked' },
        { fail: 'more than its own', code: 'overstocked' },
    ];
    for (const outcome of shelf)
        expect(await bought(outcome)).toEqual(['done', { 'buy-rope': 1, 'buy-ball-of-wool': 1 }]);
});

test('a shop that fails every time ends the plan at the third try', async () => {
    for (const outcome of [
        { fail: 'no shopkeeper' },
        { fail: 'no slot', code: 'pack-full' },
        { fail: 'the account', code: 'status-at-risk' },
    ])
        expect(await bought(outcome)).toEqual(['failed', { 'buy-rope': 3, 'buy-ball-of-wool': 0 }]);
});
