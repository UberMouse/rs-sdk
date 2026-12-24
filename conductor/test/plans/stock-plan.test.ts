// The stock plans (plans/lib/stock.ts): what ends the buying of an item, by how each purchase of it ended.
import { expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { stockPlan, type Want } from '../../plans/lib/stock';
import slayerSupplies from '../../plans/slayer-supplies';
import { defineTask, type Outcome } from '../../lib/task';
import { CounterDriver, counterOf } from '../shop-counter';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const AT = { x: 3222, z: 3218 };
const want = (item: string) => ({ item, count: () => 5, npc: 'Aemad', at: AT, stock: 5, price: 10 });
const plan = stockPlan('test-stock', 'a Rope and wool stock', [want('Rope'), want('Ball of wool')]);

/** The purchases made when Rope's runs end with `outcomes` in turn, the last repeating, and the wool's shelf is empty. */
const bought = (...outcomes: Outcome[]) => boughtWith({}, ...outcomes);
async function boughtWith({ of = plan, coins = 1_000 }, ...outcomes: Outcome[]) {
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
    const phases = of.phases.map(p => (p.task.name === 'shop' ? { ...p, task: shopOf(p.name), params: {} } : p));
    // what a full pack gives up is judged by the account's levels
    const start = world().player({ at: AT }).skill('Herblore', 1).inv('Coins', coins).build();
    const { result } = await simulatePlan({ ...of, phases }, { timeline: [start], bank: new Map([['Coins', 0]]) });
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

test('one empty shelf is enough, where a full one takes three visits', async () => {
    const of = stockPlan('test-big', 'more than the shelf holds', [{ ...want('Rope'), count: () => 15 }]);
    expect(await boughtWith({ of }, { fail: 'sold out', code: 'sold-out' })).toEqual(['done', { 'buy-rope': 1 }]);
});

// the shop task itself, at Aubury's counter: runes stay in the pack, so no bank is needed
const AIR: Want = { item: 'Air rune', count: () => 50, npc: 'Aubury', at: { x: 3253, z: 3402 }, stock: 50, price: 30 };
class Deaf extends CounterDriver {
    override send(action: Parameters<CounterDriver['send']>[0]) {
        return action.type === 'shopBuy' ? Promise.resolve({ success: true, message: 'ok' }) : super.send(action);
    }
}
async function atAubury({ left = 50, coins = 5_000, deaf = false, asCoinsReach = false }) {
    const counter = counterOf({ npc: AIR.npc, buy: [{ item: AIR.item, count: 1 }] });
    const driver = new (deaf ? Deaf : CounterDriver)(AIR.at, counter, () => left, coins);
    const wanted: Want = { ...AIR, stackable: true, ...(asCoinsReach && { asCoinsReach }) };
    const { result } = await simulatePlan(stockPlan('test-air', 'Air runes', [wanted]), {
        driver,
        bank: new Map([['Coins', 0]]),
    });
    const held = driver.state().inventory.find(i => i.name === AIR.item)?.count ?? 0;
    return { status: result.status, held, ticks: driver.state().tick };
}

test('a purchase the server ignores fails the plan, it does not end done with nothing', async () => {
    expect(await atAubury({ deaf: true })).toMatchObject({ status: 'failed', held: 0 });
});

test('a full shelf, a short one and an empty one all end done, with no wait for what is there', async () => {
    expect(await atAubury({})).toMatchObject({ status: 'done', held: 50 });
    const short = await atAubury({ left: 2 });
    expect(short).toMatchObject({ status: 'done' });
    expect(short.held).toBeGreaterThanOrEqual(2);
    const empty = await atAubury({ left: 0 });
    expect(empty.status).toBe('done');
    expect(empty.ticks).toBeLessThan(60);
});

test('too few coins: some is enough, none fails the plan, unless the item is bought as the coins reach', async () => {
    const some = await atAubury({ coins: 100 });
    expect(some.status).toBe('done');
    expect(some.held).toBeGreaterThan(0);
    expect(await atAubury({ coins: 1 })).toMatchObject({ status: 'failed', held: 0 });
    expect(await atAubury({ coins: 1, asCoinsReach: true })).toMatchObject({ status: 'done', held: 0 });
});

test('slayer-supplies buys the wool last: failing, it keeps nothing else from being bought', () => {
    const buys = slayerSupplies.phases.filter(p => p.task.name === 'shop').map(p => p.name);
    expect(buys.at(-1)).toBe('buy-ball-of-wool');
    expect(buys).toEqual(expect.arrayContaining(['buy-rope', 'buy-shantay-pass', 'buy-law-rune']));
});
