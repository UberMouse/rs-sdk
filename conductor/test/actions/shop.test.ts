import { CLEANUP_CLOSE_WAIT_TICKS } from '../../actions/modal';
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { buy, openShop, SHOP_ATTEMPTS, sell, withShop, OPEN_SHOP_WAIT_TICKS } from '../../actions/shop';
import { TimelineDriver, type TimelineOptions } from '../../core/drivers/timeline';
import { type Guard, interpret } from '../../core/interpret';
import { send } from '../../core/op';
import { shopWorld } from '../react';
import { type World, world } from '../world';
import { runOp } from './harness';

const KEEPER = { x: 3212, z: 3247 };
const idle = world().npc('Shop keeper', KEEPER.x, KEEPER.z, { index: 4, options: ['Talk-to', 'Trade'] });
const LINES = [
    { name: 'Hammer', count: 5, buyPrice: 2 },
    { name: 'Tinderbox', count: 0, buyPrice: 1 },
    { name: 'Pot', count: 40, buyPrice: 1 },
];
const carrying = idle.inv('Coins', 100).inv('Logs', 3);
const opened = carrying.shop(LINES, { logs: 4 });

const asDriver = (states: BotWorldState[]) => new TimelineDriver(states, { react: shopWorld });
const sendsOf = (d: TimelineDriver) => d.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
const hurt = (w: World) => w.player({ hp: 3 });
const countOf = (s: BotWorldState, name: string) =>
    s.inventory.filter(i => i.name === name).reduce((n, i) => n + i.count, 0);
/** Fires below 5 HP: aborts the op, then sends a marker 'eat' (the eat it stands for needs the shop shut). */
const lowHp: Guard = {
    name: 'low-hp',
    policy: 'abort',
    when: s => (s.player?.hp ?? 10) < 5,
    *run() {
        yield* send({ type: 'none', reason: 'eat' });
        return { fail: 'ate' };
    },
};
/** The shop world, but a buy never lands: its wait is still running when an abort comes. */
const ignoresBuys: TimelineOptions['react'] = (a, s) => (a.type === 'shopBuy' ? undefined : shopWorld(a, s));
const sendsOfType = (sends: BotAction[], type: string) => sends.filter(s => s.type === type);

describe('openShop', () => {
    test('a name, a pattern or an NPC picks the shopkeeper; a name that matches nobody is npc-not-found', async () => {
        const two = idle.npc('Bob', KEEPER.x + 1, KEEPER.z, { index: 9, options: ['Talk-to', 'Trade'] });
        const states = [two.build(), opened.tick(1).build()];
        expect((await runOp(states, ctx => openShop(ctx, 'bob'))).sends[0]).toMatchObject({ npcIndex: 9 });
        expect((await runOp(states, ctx => openShop(ctx, /^bob$/i))).sends[0]).toMatchObject({ npcIndex: 9 });
        const bob = two.build().nearbyNpcs[1]!;
        expect((await runOp(states, ctx => openShop(ctx, bob))).sends[0]).toMatchObject({ npcIndex: 9 });
        const missing = await runOp(states, ctx => openShop(ctx, 'Aubury'));
        expect(missing.result).toMatchObject({ ok: false, reason: 'npc-not-found' });
        expect(missing.sends).toEqual([]);
    });

    test('with no target the nearest NPC offering Trade is used when no shop keeper stands there', async () => {
        const w = world()
            .player({ at: KEEPER })
            .npc('Man', KEEPER.x, KEEPER.z, { index: 1, options: ['Talk-to'] })
            .npc('Bob', KEEPER.x + 5, KEEPER.z, { index: 2, options: ['Talk-to', 'Trade'] })
            .npc('Aubury', KEEPER.x + 1, KEEPER.z, { index: 3, options: ['Talk-to', 'Trade'] });
        const { sends } = await runOp([w.build(), opened.tick(1).build()], openShop);
        expect(sends[0]).toMatchObject({ npcIndex: 3, reason: 'Trade Aubury' });
        const none = await runOp(world().series(1), openShop);
        expect(none.result).toMatchObject({ ok: false, reason: 'npc-not-found' });
    });

    test('among same-named NPCs the one offering Trade is used, even when farther', async () => {
        const w = world()
            .player({ at: KEEPER })
            .npc('Dwarf', KEEPER.x + 1, KEEPER.z, { index: 7, options: ['Talk-to'] })
            .npc('Dwarf', KEEPER.x + 3, KEEPER.z, { index: 8, options: ['Talk-to', 'Trade'] });
        const { sends } = await runOp([w.build(), opened.tick(1).build()], ctx => openShop(ctx, 'Dwarf'));
        expect(sends[0]).toMatchObject({ npcIndex: 8, reason: 'Trade Dwarf' });
    });

    test('among same-named traders a reachable one is used, even when an unreachable one is nearer', async () => {
        const w = world()
            .player({ at: KEEPER })
            .npc('Dwarf', KEEPER.x + 1, KEEPER.z, { index: 7, options: ['Talk-to', 'Trade'], reachable: false })
            .npc('Dwarf', KEEPER.x + 3, KEEPER.z, { index: 8, options: ['Talk-to', 'Trade'] });
        const { sends } = await runOp([w.build(), opened.tick(1).build()], ctx => openShop(ctx, 'Dwarf'));
        expect(sends[0]).toMatchObject({ npcIndex: 8 });
    });

    test('with no target, a reachable trading NPC beats a nearer unreachable one', async () => {
        const w = world()
            .player({ at: KEEPER })
            .npc('Bob', KEEPER.x + 1, KEEPER.z, { index: 7, options: ['Trade'], reachable: false })
            .npc('Aubury', KEEPER.x + 3, KEEPER.z, { index: 8, options: ['Trade'] });
        const { sends } = await runOp([w.build(), opened.tick(1).build()], ctx => openShop(ctx));
        expect(sends[0]).toMatchObject({ npcIndex: 8 });
    });

    test("a can't-reach message from before the send is not an answer to it", async () => {
        const old = idle.message("I can't reach that!");
        const { result, driver } = await runOp(old.series(1), openShop);
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
        expect(driver.state().tick).toBe(OPEN_SHOP_WAIT_TICKS);
    });
});

/** The opened shop with `n` more unstackable items held (it holds coins and 3 logs already: 4 of the 28 slots). */
const filler = (n: number) =>
    Array.from({ length: n }, (_, i) => i).reduce((w, i) => w.inv(`Oak logs ${i}`, 1, { id: 2000 + i }), opened);

const HAMMER = /^hammer$/i;
const LOGS = /^logs$/i;

describe('buy', () => {
    test('streams Buy-10/5/1 packets, each waiting for its items', async () => {
        const { result, sends } = await runOp(opened.series(1), ctx => buy(ctx, 'pot', 17), { react: shopWorld });
        expect(result).toMatchObject({ ok: true, amountBought: 17 });
        expect(sends.map(s => s.type === 'shopBuy' && s.amount)).toEqual([10, 5, 1, 1]);
    });

    test('fewer than asked arriving is partial-fill with what did arrive', async () => {
        const { result } = await runOp(opened.series(1), ctx => buy(ctx, HAMMER, 8), { react: shopWorld });
        expect(result).toEqual({
            ok: false,
            reason: 'partial-fill',
            amountBought: 5,
            message: 'Bought Hammer x5 of 8 requested',
        });
    });

    test('what a player says at the counter is not the server refusing the purchase', async () => {
        const told = opened.tick(1).message('do you have enough coins?', 2);
        const landed = told.tick(5).inv('Hammer', 1);
        const waiting = [2, 3, 4].map(t => told.tick(t).build());
        const states = [opened.build(), told.build(), ...waiting, landed.build()];
        expect((await runOp(states, ctx => buy(ctx, HAMMER, 1))).result).toMatchObject({ ok: true });
    });

    test('a shop that closes before the full amount arrived is shop-not-open with what did', async () => {
        const tenIn = opened.inv('Pot', 10).tick(1);
        const closed = carrying.inv('Pot', 10).tick(2);
        const { result, sends } = await runOp([opened.build(), tenIn.build(), closed.build()], ctx =>
            buy(ctx, 'pot', 12),
        );
        expect(result).toEqual({
            ok: false,
            reason: 'shop-not-open',
            amountBought: 10,
            message: 'Shop closed with Pot x10 of 12 bought',
        });
        // 10, 1 and 1 went together; the close ends the wait at once and nothing more is sent.
        expect(sends).toHaveLength(3);
    });

    test('a line with nothing on the shelf is out-of-stock, before any send', async () => {
        const { result, sends } = await runOp(opened.series(1), ctx => buy(ctx, /tinderbox/i));
        expect(result).toEqual({
            ok: false,
            reason: 'out-of-stock',
            amountBought: 0,
            message: 'Tinderbox is out of stock',
        });
        expect(sends).toEqual([]);
    });

    test('a full inventory with no stack of the item is no-inventory-space; a stack still buys', async () => {
        const full = filler(24);
        const none = await runOp(full.series(1), ctx => buy(ctx, HAMMER));
        expect(none.result).toEqual({
            ok: false,
            reason: 'no-inventory-space',
            amountBought: 0,
            message: 'No inventory space to buy Hammer',
        });
        expect(none.sends).toEqual([]);
        const stacked = await runOp(
            // Holding one is what lets the buy through to a send: the server stacks or refuses.
            filler(23).inv('Hammer', 1).series(1),
            ctx => buy(ctx, HAMMER),
        );
        expect(stacked.sends).toHaveLength(SHOP_ATTEMPTS);
    });
});

describe('sell', () => {
    test('sells that many one packet at a time, re-resolving the shop slot before each', async () => {
        const { result, sends, driver } = await runOp(opened.series(1), ctx => sell(ctx, LOGS, 3), {
            react: shopWorld,
        });
        expect(result).toEqual({ ok: true, amountSold: 3, message: 'Sold Logs x3' });
        expect(sendsOfType(sends, 'shopSell')).toHaveLength(3);
        // Coins move to the back of the inventory as logs leave, so the logs' slot changes under the sender.
        expect(sends.map(s => s.type === 'shopSell' && s.slot)).toEqual([1, 0, 0]);
        expect(countOf(driver.state(), 'Coins')).toBe(112);
    });

    test('a refusal after some sold says how many went first, counted or all', async () => {
        const sold = carrying.inv('Logs', 2).shop(LINES, { logs: 4 });
        const refusal = sold.tick(2).message("You can't sell this item to this shop.");
        for (const amount of [3, 'all'] as const) {
            const { result } = await runOp([opened.build(), sold.tick(1).build(), refusal.build()], ctx =>
                sell(ctx, LOGS, amount),
            );
            expect(result).toEqual({
                ok: false,
                reason: 'rejected',
                amountSold: 1,
                message: "Shop doesn't buy Logs (sold x1 of 3 first)",
            });
        }
    });

    test('a shop that closes with a packet in flight is shop-not-open, not sold, counted or all', async () => {
        // A closed shop lists no inventory, which once read as every unit sold. Here nothing left while
        // the shop showed open, so nothing counts as sold, whatever the inventory shows after.
        const closed = carrying.inv('Logs', 2).tick(1);
        for (const amount of [2, 'all'] as const) {
            const { result, sends, driver } = await runOp([opened.build(), closed.build()], ctx =>
                sell(ctx, LOGS, amount),
            );
            const requested = amount === 'all' ? 3 : amount;
            expect(result).toEqual({
                ok: false,
                reason: 'shop-not-open',
                amountSold: 0,
                message: `Shop closed with Logs x0 of ${requested} sold`,
            });
            expect(sends).toHaveLength(1);
            expect(driver.state().tick).toBe(1);
        }
    });

    test('a shop that closes after some sold reports what left while it was open, counted or all', async () => {
        const one = carrying.inv('Logs', 2).shop(LINES, { logs: 4 }).tick(1);
        const closed = carrying.inv('Logs', 1).tick(2);
        for (const amount of [3, 'all'] as const) {
            const { result, sends } = await runOp([opened.build(), one.build(), closed.build()], ctx =>
                sell(ctx, LOGS, amount),
            );
            expect(result).toEqual({
                ok: false,
                reason: 'shop-not-open',
                amountSold: 1,
                message: 'Shop closed with Logs x1 of 3 sold',
            });
            expect(sends).toHaveLength(2);
        }
    });

    test("a can't-sell message from before the send is not an answer to it", async () => {
        const old = opened.message("You can't sell this item.");
        const { result } = await runOp(old.series(1), ctx => sell(ctx, LOGS, 1), { react: shopWorld });
        expect(result).toMatchObject({ ok: true });
    });
});

describe('withShop', () => {
    test('opens, runs the body with the shop open, then closes and reports the close', async () => {
        const driver = asDriver([idle.build(), opened.tick(1).build()]);
        const r = await interpret(
            withShop(
                driver,
                undefined,
                (function* () {
                    yield* send({ type: 'none', reason: 'body' });
                    return 7;
                })(),
            ),
            { driver },
        );
        expect(r).toEqual({
            kind: 'returned',
            value: { ok: true, value: 7, closed: { ok: true, message: 'Shop closed' } },
        });
        expect(sendsOf(driver)).toEqual(['Trade Shop keeper', 'body', 'close shop']);
    });

    test('an abort while the buy is still waiting closes the shop first, then the guard runs', async () => {
        // The buy never lands, so HP drops while its wait is mid-flight: only withShop's finally can
        // close the shop. The guard's work (an eat, here a marker send) must come after the close, as the
        // open shop hides the inventory it would eat from.
        const driver = new TimelineDriver([opened.build(), opened.tick(1).build(), hurt(opened).tick(2).build()], {
            react: ignoresBuys,
        });
        const r = await interpret(withShop(driver, undefined, buy(driver, HAMMER)), { driver, guards: [lowHp] });
        expect(r).toEqual({ kind: 'aborted', by: 'low-hp', outcome: { fail: 'ate' } });
        expect(sendsOf(driver)).toEqual(['buy Hammer', 'close shop', 'eat']);
        expect(driver.state().shop.isOpen).toBe(false);
        expect(countOf(driver.state(), 'Hammer')).toBe(0);
    });

    test('a stop while the buy is still waiting closes the shop too', async () => {
        const driver = new TimelineDriver([opened.build()], { react: ignoresBuys });
        const r = await interpret(withShop(driver, undefined, buy(driver, HAMMER)), {
            driver,
            onTick: s => (s.tick >= 2 ? 'time up' : null),
        });
        expect(r).toEqual({ kind: 'cancelled', reason: 'time up' });
        expect(sendsOf(driver)).toEqual(['buy Hammer', 'close shop']);
        expect(driver.state().shop.isOpen).toBe(false);
    });

    test('cancelled mid-open, a shop that opens late is closed before the guard runs', async () => {
        const states = idle.series(6, (w, i) => (i >= 3 ? hurt(w).shop([]) : i >= 1 ? hurt(w) : w));
        const driver = asDriver(states);
        const r = await interpret(withShop(driver, undefined, buy(driver, HAMMER)), { driver, guards: [lowHp] });
        expect(r).toMatchObject({ kind: 'aborted', by: 'low-hp' });
        expect(sendsOf(driver)).toEqual(['Trade Shop keeper', 'close shop', 'eat']);
        expect(driver.state().shop.isOpen).toBe(false);
    });

    test('cancelled mid-open with no shop showing, one close is still sent', async () => {
        const driver = asDriver([idle.build(), hurt(idle).tick(1).build()]);
        const r = await interpret(withShop(driver, undefined, buy(driver, HAMMER)), { driver, guards: [lowHp] });
        expect(r).toMatchObject({ kind: 'aborted', by: 'low-hp' });
        expect(sendsOf(driver)).toEqual(['Trade Shop keeper', 'close shop (open not confirmed)', 'eat']);
        expect(driver.state().tick).toBe(1 + CLEANUP_CLOSE_WAIT_TICKS);
    });
});
