import { beforeEach, describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { CLEANUP_CLOSE_WAIT_TICKS } from '../../actions/modal';
import { CLOSE_SHOP_WAIT_TICKS, forgetSurplusWaits, OPEN_SHOP_WAIT_TICKS } from '../../actions/shop';
import { walkBudgetTicks } from '../../actions/walk';
import { TimelineDriver, type TimelineOptions } from '../../core/drivers/timeline';
import { DEFAULT_STUCK_AFTER_MS } from '../../lib/engine';
import { TICK_MS } from '../../lib/util';
import { configId } from '../../lib/packs';
import { lacksIn, lacksToWaitFor, othersSpoiled } from '../../lib/restock';
import { shopLayouts } from '../../lib/shop-stock';
import { resetShopLedger, serverSum } from '../../lib/shop-ledger';
import shop from '../../tasks/shop';
import { door, fakePaths, noCrossings, withoutInterim } from '../paths';
import { shopReact, walking } from '../react';
import { refusalResult } from '../stops';
import { withSilentTicks } from '../silent';
import { simulate, type Simulation, logged } from '../simulate';
import { type World, world } from '../world';

const KEEPER = { x: 3212, z: 3247 };
const OPEN = 'Trade Shop keeper';
const CLOSE = 'close shop';
/** The close withShop sends after an open that timed out, in case it lands late. */
const CLOSE_UNCONFIRMED = 'close shop (open not confirmed)';
const LINES = [
    { name: 'Hammer', count: 5, buyPrice: 2 },
    { name: 'Tinderbox', count: 0, buyPrice: 1 },
    { name: 'Pot', count: 40, buyPrice: 1 },
];
const PAYS = { logs: 4, shrimps: 1 };
const react = shopReact(LINES, PAYS);
const standing = world()
    .player({ at: KEEPER })
    .npc('Shop keeper', KEEPER.x, KEEPER.z + 1, { index: 4, options: ['Talk-to', 'Trade'] });
const carrying = standing.inv('Coins', 100).inv('Logs', 3).inv('Shrimps', 1);
const NPC = { npc: 'Shop keeper' };
/** A shop that opens but whose items never move. */
const opensOnly: TimelineOptions['react'] = (action, state) =>
    action.type === 'interactNpc' || action.type === 'closeShop' ? react(action, state) : undefined;
/** A shop that opens and trades but ignores every close. */
const staysOpen: TimelineOptions['react'] = (action, state) =>
    action.type === 'closeShop' || action.type === 'closeModal' ? undefined : react(action, state);
/**
 * The shop opens on tick 1 and a packet sent then lands on tick 2, the tick HP drops: the low-HP guard
 * cancels the op's wait before it sees the items move, so the op never reports them.
 */
const hurtOnLanding = (w: World) => w.series(60, (x, i) => x.player({ hp: i >= 2 && i < 4 ? 3 : 10 }));
const sentAs = (r: Simulation, reason: string) =>
    r.commands.flatMap(c => (c.type === 'send' && c.action.reason === reason ? [c.action] : []));
const refusal = refusalResult(shop, carrying);
/** A message the server answers a sell with, arriving from tick 2 on. */
const answers = (w: World, text: string) => w.series(60, (x, i) => (i >= 2 ? x.message(text) : x));

describe('shop: the trip', () => {
    test('opens the shop, sells, buys, closes, and is done reporting the coins', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs' }], buy: [{ item: 'Hammer', count: 2 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('finish: all 2 trades made; coins received 12, spent 4');
        // Sell-all moves one slot a packet (each unstackable log is a slot), buys go 1, 1 for a count of 2.
        expect(r.sends).toEqual([OPEN, ...Array(3).fill('sell Logs'), ...Array(2).fill('buy Hammer'), CLOSE]);
        expect(r.steps).toEqual(['trade', 'finish']);
        expect(r.result.inventoryDelta).toEqual({ Logs: -3, Hammer: 2, Coins: 8 });
        expect(logged(r)).toEqual([
            'sold Logs: Sold Logs x3; coins +12',
            'bought Hammer: Bought Hammer x2; coins 112 -> 108',
        ]);
    });

    test('a count sells only that many', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs', count: 1 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.reason).toBe('finish: all 1 trades made; coins received 4, spent 0');
        expect(r.result.inventoryDelta).toEqual({ Logs: -1, Coins: 4 });
    });

    test('a buy-only run needs no selling', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Pot', count: 12 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.reason).toBe('finish: all 1 trades made; coins received 0, spent 12');
        expect(sentAs(r, 'buy Pot')).toMatchObject([{ amount: 10 }, { amount: 1 }, { amount: 1 }]);
    });

    test('a price within the guard goes through', async () => {
        const r = await simulate(shop, {
            params: {
                ...NPC,
                sell: [{ item: 'Logs', minUnitPrice: 4 }],
                buy: [{ item: 'Hammer', count: 1, maxUnitPrice: 2 }],
            },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
    });

    test('a shop left open before the run is closed at its start, and never traded with', async () => {
        const open = carrying.shop(LINES, PAYS, 'Aubury');
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: open.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        // The engine's run-start close (its closeModal reads "close shop" too), not the task's own.
        expect(r.steps).toEqual(['close-leftover', 'trade', 'finish']);
        expect(r.sends).toEqual([CLOSE, OPEN, 'buy Hammer', CLOSE]);
    });

    test('a shop that will not close three times in a row fails the run', async () => {
        const open = carrying.shop(LINES, PAYS);
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: open.series(1),
            react: staysOpen,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            'close-stale-shop: cannot close a shop left open: Shop close timeout - shop.isOpen=true, interface.isOpen=true',
        );
        // The engine's two run-start closes, then the task's three, each a close and a second attempt.
        const twice = [CLOSE, `${CLOSE} (second attempt)`];
        expect(r.sends).toEqual([...twice, ...twice, ...twice, ...twice]);
    });

    test('far from the shop it walks there first, then trades', async () => {
        const away = carrying.player({ at: { x: KEEPER.x, z: KEEPER.z + 40 } });
        const r = await simulate(shop, {
            params: { ...NPC, at: KEEPER, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: away.series(1),
            react: walking(react),
            // The test's open ground, not the farm fences and stile the world index has between here and the shop.
            walkWorld: noCrossings(),
        });
        expect(withoutInterim(r.sends)).toEqual([`walk to (${KEEPER.x}, ${KEEPER.z})`, OPEN, 'buy Hammer', CLOSE]);
        expect(r.steps).toEqual(['walk-to-shop', 'trade', 'finish']);
        expect(r.result.status).toBe('done');
    });

    test('within reach of the shop it does not walk', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, at: KEEPER, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.steps).toEqual(['trade', 'finish']);
    });

    test('above the shop it walks down first when the shop names its floor', async () => {
        const upstairs = carrying.player({ at: { ...KEEPER, level: 1 } });
        const first = async (at: { x: number; z: number; level?: number }) =>
            (
                await simulate(shop, {
                    params: { ...NPC, at, sell: [{ item: 'Logs' }] },
                    timeline: upstairs.series(1),
                    react,
                })
            ).steps[0];
        expect(await first({ ...KEEPER, level: 0 })).toBe('walk-to-shop');
        expect(await first(KEEPER)).toBe('trade');
    });

    test('three failed walks in a row fail the run', async () => {
        const away = carrying.player({ at: { x: KEEPER.x, z: KEEPER.z + 40 } });
        const r = await simulate(shop, {
            params: { ...NPC, at: KEEPER, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: away.series(1),
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' })),
            walkWorld: noCrossings(),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            `walk-to-shop: cannot walk to shop (3212,3247): No path to (3212, 3247) from (3212, ${KEEPER.z + 40}): blocked`,
        );
        expect(r.sends).toEqual([]);
    });

    test('a far shop takes several walks: each that ran out of ticks nearer the shop is not a failure', async () => {
        // 1500 tiles east, running 2 a tick: each walk's 200 ticks cover 400 tiles, so three run out
        // (FAIL_LIMIT) and the fourth arrives.
        const away = carrying.player({ at: { x: KEEPER.x + 1500, z: KEEPER.z } });
        const r = await simulate(shop, {
            params: { ...NPC, at: KEEPER, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: away.series(1),
            react: walking(react),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.stepRuns['walk-to-shop']).toBe(4);
        expect(logged(r).filter(m => String(m).startsWith('walk to shop'))).toEqual(
            [4312, 3912, 3512].map(
                x =>
                    `walk to shop (3212,3247) not there yet: Walk to (3212, 3247) ran out of its 200 ticks at (${x}, 3247)`,
            ),
        );
    });

    test('three walks that run out of ticks where they started fail the run with the last walk message', async () => {
        // A door between the bot and the shop that never opens, and a bot that cannot move.
        const from = { x: KEEPER.x, z: KEEPER.z - 15 };
        const shut = door(from.x, from.z + 5);
        const paths = fakePaths(
            () => ({
                success: true,
                reachedDestination: true,
                waypoints: [
                    { ...shut, level: 0 },
                    { ...KEEPER, level: 0 },
                ],
            }),
            [shut],
        );
        const behindDoor = carrying.player({ at: from }).loc('Door', shut.x, shut.z, { options: ['Open'] });
        // The watchdog's 90 s is shorter than three walks standing still: out of the way.
        const r = await simulate(withSilentTicks(shop, (10 * DEFAULT_STUCK_AFTER_MS) / TICK_MS), {
            params: { ...NPC, at: KEEPER, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: behindDoor.series(1),
            pathfinder: paths,
            react: walking(react, () => true),
        });
        const budget = walkBudgetTicks(15);
        const message = `Walk to (3212, 3247) ran out of its ${budget} ticks at (${from.x}, ${from.z})`;
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(`walk-to-shop: cannot walk to shop (3212,3247): ${message}`);
        expect(logged(r).filter(m => String(m).startsWith('walk to shop'))).toEqual(
            Array.from({ length: 3 }, () => `walk to shop (3212,3247) failed: ${message}`),
        );
    });
});

describe('shop: failures', () => {
    test('no shopkeeper in view fails after three opens in a row, nothing sent', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: world().inv('Coins', 5).series(1),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            'trade: cannot open shop via "Shop keeper": Shopkeeper not found: /^Shop keeper$/i',
        );
        expect(logged(r)).toHaveLength(3);
        expect(r.sends).toEqual([]);
    });

    test('two same-named NPCs, only the farther one trades: it is opened', async () => {
        const dwarves = world()
            .player({ at: KEEPER })
            .inv('Coins', 5)
            .npc('Shop keeper', KEEPER.x, KEEPER.z + 1, { index: 3, options: ['Talk-to'] })
            .npc('Shop keeper', KEEPER.x, KEEPER.z + 3, { index: 4, options: ['Talk-to', 'Trade'] });
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: dwarves.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(
            r.commands.flatMap(c => (c.type === 'send' && c.action.type === 'interactNpc' ? [c.action.npcIndex] : [])),
        ).toEqual([4]);
    });

    test('same-named NPCs none of which trade fail clearly with no-trade-option', async () => {
        const w = world()
            .player({ at: KEEPER })
            .inv('Coins', 5)
            .npc('Shop keeper', KEEPER.x, KEEPER.z + 1, { index: 3, options: ['Talk-to'] })
            .npc('Shop keeper', KEEPER.x, KEEPER.z + 3, { index: 4, options: ['Talk-to'] });
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: w.series(1),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('trade: cannot open shop via "Shop keeper": No trade option on NPC');
        expect(r.sends).toEqual([]);
    });

    test('three opens that time out fail the run before the watchdog', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: carrying.series(1),
        });
        expect(r.result.reason).toBe('trade: cannot open shop via "Shop keeper": Timed out waiting for shop to open');
        // Each timed-out open waits a while for a late open, then sends a close anyway.
        expect(r.sends).toEqual([OPEN, CLOSE_UNCONFIRMED, OPEN, CLOSE_UNCONFIRMED, OPEN, CLOSE_UNCONFIRMED]);
        const ticks = r.driver.state().tick;
        expect(ticks).toBe(3 * (OPEN_SHOP_WAIT_TICKS + CLEANUP_CLOSE_WAIT_TICKS));
        expect(ticks * TICK_MS).toBeLessThan(shop.stuckAfterMs ?? 0);
    });

    test('an open that fails twice and then goes through does not fail the run', async () => {
        let opens = 0;
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: carrying.series(1),
            react,
            respond: a =>
                a.reason === OPEN && ++opens <= 2 ? { success: false, message: 'not connected' } : undefined,
        });
        expect(r.result.status).toBe('done');
        expect(logged(r).slice(0, 2)).toEqual([
            'open shop failed (send-failed): not connected',
            'open shop failed (send-failed): not connected',
        ]);
    });

    test('a shop that does not buy the item fails the run naming the coins received so far, shop closed', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs' }] },
            timeline: answers(carrying, "You can't sell this item to this shop."),
            react: opensOnly,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            "trade: sell Logs failed (rejected): Shop doesn't buy Logs; coins received so far 0",
        );
        expect(r.sends).toEqual([OPEN, 'sell Logs', CLOSE]);
    });

    test('a sale that does not land fails the run', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs' }] },
            timeline: carrying.series(1),
            react: opensOnly,
        });
        expect(r.result.reason).toBe(
            'trade: sell Logs failed (timeout): Failed to sell Logs (timeout); coins received so far 0',
        );
    });

    test('coins received before a failing sale are reported', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs', count: 1 }, { item: 'Shrimps' }] },
            timeline: carrying.series(1),
            // The shop buys the logs, then answers the shrimps with a refusal.
            react: (a, s) =>
                a.type === 'shopSell' && a.reason === 'sell Shrimps'
                    ? t => world(t).message("You can't sell this item to this shop.").build()
                    : react(a, s),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            "trade: sell Shrimps failed (rejected): Shop doesn't buy Shrimps; coins received so far 4",
        );
    });

    test('no slot for the first purchase fails pack-full, with nothing sent but the open and close', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: standing.inv('Coins', 100).inv('Logs', 27).series(1),
            react,
        });
        expect(r.result).toMatchObject({ status: 'failed', code: 'pack-full' });
        expect(r.sends).toEqual([OPEN, CLOSE]);
    });

    test('a purchase that does not land fails the run with the coins left', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 2 }] },
            timeline: carrying.series(1),
            react: opensOnly,
        });
        expect(r.result.reason).toBe(
            'trade: buy Hammer x2 failed (timeout, got 0): Failed to buy Hammer (no coins, out of stock, or full inventory?); 100 coins left',
        );
        // Two Buy-1s and the close together; nothing arrived and the game said nothing, so it is all sent once more.
        const round = ['buy Hammer', 'buy Hammer', CLOSE];
        expect(r.sends).toEqual([OPEN, ...round, OPEN, ...round]);
    });

    test('an item out of stock, one not stocked, and a short fill each fail the run', async () => {
        const out = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Tinderbox', count: 1 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(out.result.reason).toBe(
            'trade: buy Tinderbox x1 failed (out-of-stock, got 0): Tinderbox is out of stock; 100 coins left',
        );
        const missing = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Gold', count: 1 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(missing.result.reason).toBe(
            'trade: buy Gold x1 failed (item-not-found, got 0): Item not found in shop: /^Gold$/i; 100 coins left',
        );
        const short = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 8 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(short.result.reason).toBe(
            'trade: buy Hammer x8 failed (partial-fill, got 5): Bought Hammer x5 of 8 requested; 90 coins left',
        );
        expect(short.sends.at(-1)).toBe(CLOSE);
    });

    test('a short fill with minCount arrived counts as made; below it the run fails', async () => {
        const enough = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 8, minCount: 5 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(enough.result.status).toBe('done');
        expect(enough.result.reason).toEndWith('; short: Hammer 5 of 8');
        expect(enough.result.inventoryDelta).toEqual({ Hammer: 5, Coins: -10 });
        expect(logged(enough)).toContain(
            'buy Hammer: 5 of 8 arrived, enough (minCount 5): Bought Hammer x5 of 8 requested',
        );
        expect(enough.sends.at(-1)).toBe(CLOSE);
        const short = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 8, minCount: 6 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(short.result.reason).toBe(
            'trade: buy Hammer x8 failed (partial-fill, got 5): Bought Hammer x5 of 8 requested; 90 coins left',
        );
    });

    test('minCount 0 takes what there is, even nothing', async () => {
        const out = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Tinderbox', count: 1, minCount: 0 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(out.result.status).toBe('done');
        expect(out.result.reason).toContain('short: Tinderbox 0 of 1');
    });

    test('refuses a minCount above the count', async () => {
        const r = await refusal({ ...NPC, buy: [{ item: 'Hammer', count: 2, minCount: 3 }] });
        expect(r.reason).toBe('preflight: buy Hammer: minCount 3 is above count 2');
    });

    test('a shop that will not close once the trades are made fails the run', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: carrying.series(1),
            react: staysOpen,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            'trade: cannot close the shop after trading: Shop close timeout - shop.isOpen=true, interface.isOpen=true',
        );
        expect(r.driver.state().tick).toBeLessThan(60 + CLOSE_SHOP_WAIT_TICKS);
    });
});

describe('shop: price checks', () => {
    test('a sell price below minUnitPrice fails before any sale, shop closed', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs', minUnitPrice: 5 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.reason).toBe('trade: shop pays 4 gp each for Logs, below minUnitPrice 5');
        expect(r.sends).toEqual([OPEN, CLOSE]);
    });

    test('a sell the shop does not quote cannot be checked', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Shrimps', minUnitPrice: 1 }] },
            timeline: carrying.series(1),
            react: shopReact(LINES, {}),
        });
        expect(r.result.reason).toBe('trade: shop does not quote Shrimps, cannot check minUnitPrice 1');
    });

    test('a buy price above maxUnitPrice fails, and an item not stocked cannot be checked', async () => {
        const dear = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 1, maxUnitPrice: 1 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(dear.result.reason).toBe('trade: shop asks 2 gp each for Hammer, above maxUnitPrice 1');
        expect(dear.sends).toEqual([OPEN, CLOSE]);
        const missing = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Gold', count: 1, maxUnitPrice: 9 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(missing.result.reason).toBe('trade: shop does not stock Gold, cannot check maxUnitPrice 9');
    });
});

/**
 * A shop whose arrows cost 3 gp at first and 1 gp more for every 10 sold, while its quote stays 3 as
 * the client's does (worked out at default stock). `quoteRises` makes the quote follow the shelf.
 */
function rampingShop(opts: { quoteRises?: boolean; stock?: number } = {}): TimelineOptions['react'] {
    const full = 100;
    const price = (left: number) => 3 + Math.floor((full - left) / 10);
    const stocked = shopReact([{ name: 'Iron arrow', count: opts.stock ?? full, buyPrice: 3, id: 884 }]);
    return (action, state) => {
        if (action.type !== 'shopBuy') return stocked(action, state);
        return s => {
            const line = s.shop.shopItems[0];
            if (!line) return s;
            const held = (id: number) => s.inventory.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
            const coinsId = s.inventory.find(i => i.name === 'Coins')?.id ?? 995;
            const moved = Math.min(action.amount, line.count);
            let cost = 0;
            for (let i = 0; i < moved; i++) cost += price(line.count - i);
            const left = line.count - moved;
            const next = world(s)
                .inv('Coins', held(coinsId) - cost, { id: coinsId })
                .inv('Iron arrow', held(line.id) + moved, { id: line.id })
                .build();
            const buyPrice = opts.quoteRises ? price(left) : line.buyPrice;
            return { ...next, shop: { ...next.shop, shopItems: [{ ...line, count: left, buyPrice }] } };
        };
    };
}

/** The size of each arrow buy sent, in order. */
const amounts = (r: Simulation) => sentAs(r, 'buy Iron arrow').map(a => (a.type === 'shopBuy' ? a.amount : 0));

describe('shop: a price-limited buy', () => {
    const rich = standing.inv('Coins', 1000).inv('Shrimps', 1);
    const ARROWS = { item: 'Iron arrow', count: 80, minCount: 20, maxUnitPrice: 6 };
    const run = (buy: object, shopping: TimelineOptions['react'], timeline = rich.series(1)) =>
        simulate(shop, { params: { ...NPC, buy: [buy] }, timeline, react: shopping });

    test('stops once a lot cost more than the limit, and is done with what arrived', async () => {
        const r = await run(ARROWS, rampingShop());
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('price-stop');
        // One to see the price, then tens: the lot of units 32 to 41 averages above 6.
        expect(amounts(r)).toEqual([1, 10, 10, 10, 10]);
        expect(r.result.inventoryDelta).toEqual({ 'Iron arrow': 41, Coins: -187 });
        expect(r.result.reason).toBe(
            'finish: all 1 trades made; coins received 0, spent 187; short: Iron arrow 41 of 80 (price)',
        );
        expect(logged(r)).toContain(
            'buy Iron arrow: 41 of 80 arrived, enough (minCount 20): the last lot cost 6.1 gp each, above maxUnitPrice 6',
        );
        expect(r.sends.at(-1)).toBe(CLOSE);
    });

    test('stops on the quote too, where it does rise', async () => {
        const r = await run(ARROWS, rampingShop({ quoteRises: true }));
        expect(amounts(r)).toEqual([1, 10, 10, 10, 10]);
        expect(r.result.reason).toEndWith('; short: Iron arrow 41 of 80 (price)');
        expect(logged(r)).toContain(
            'buy Iron arrow: 41 of 80 arrived, enough (minCount 20): shop asks 7 gp each for Iron arrow, above maxUnitPrice 6',
        );
    });

    test('a price stop below minCount fails', async () => {
        const r = await run({ ...ARROWS, minCount: 60 }, rampingShop());
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            'trade: buy Iron arrow x80 stopped at its price limit (got 41): the last lot cost 6.1 gp each, above maxUnitPrice 6; 813 coins left',
        );
    });

    test('a shelf already dear costs one unit to find out', async () => {
        const r = await run(ARROWS, rampingShop({ stock: 50 }));
        expect(amounts(r)).toEqual([1]);
        expect(r.result.reason).toBe(
            'trade: buy Iron arrow x80 stopped at its price limit (got 1): the last lot cost 8 gp each, above maxUnitPrice 6; 992 coins left',
        );
    });

    test('a lot that runs out of stock ends the buy', async () => {
        const r = await run({ ...ARROWS, maxUnitPrice: 40 }, rampingShop({ stock: 25 }));
        expect(amounts(r)).toEqual([1, 10, 10, 1, 1, 1, 1]);
        expect(r.result.reason).toEndWith('; short: Iron arrow 25 of 80');
    });

    test('without minCount only the opening quote is checked', async () => {
        const r = await run({ item: 'Iron arrow', count: 80, maxUnitPrice: 6 }, rampingShop({ quoteRises: true }));
        expect(r.result.status).toBe('done');
        expect(amounts(r)).toEqual(Array(8).fill(10));
        expect(r.result.inventoryDelta).toEqual({ 'Iron arrow': 80, Coins: -520 });
    });

    test('a buy cut off mid-way resumes from the honest count and still stops at the price', async () => {
        const r = await run(ARROWS, rampingShop(), hurtOnLanding(rich));
        expect(r.result.status).toBe('done');
        expect(r.result.stepRuns).toMatchObject({ trade: 2, 'interrupt:low-hp': 1 });
        // The unit that landed as the step was cut off counts; the resumed run looks at the price again.
        expect(amounts(r)).toEqual([1, 1, 10, 10, 10, 10]);
        expect(r.result.inventoryDelta).toEqual({ 'Iron arrow': 42, Shrimps: -1, Coins: -190 });
        expect(r.result.reason).toBe(
            'finish: all 1 trades made; coins received 0, spent 190; short: Iron arrow 42 of 80 (price)',
        );
    });

    test('a long buy hands its rest to the next run of the step before the budget runs short', async () => {
        // Each lot takes 12 ticks to show: 400 arrows need more than half the step's 750-tick budget.
        const stocked = shopReact([{ name: 'Iron arrow', count: 500, buyPrice: 3, id: 884 }]);
        const slow: TimelineOptions['react'] = (a, s) => {
            const effect = stocked(a, s);
            if (a.type !== 'shopBuy' || !effect) return effect;
            const at = s.tick + 12;
            // A copy until then: the driver drops an effect that hands its state back.
            return now => (now.tick >= at ? effect(now) : { ...now });
        };
        const r = await run(
            { item: 'Iron arrow', count: 400, minCount: 400, maxUnitPrice: 40 },
            slow,
            standing.inv('Coins', 2000).series(1),
        );
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ 'Iron arrow': 400, Coins: -1200 });
        expect(r.result.stepRuns).toEqual({ trade: 2, finish: 1 });
        expect(logged(r).filter(l => l.endsWith('the step runs again for the rest'))).toHaveLength(1);
        expect(r.result.reason).toBe('finish: all 1 trades made; coins received 0, spent 1200');
    });

    test('a lot over the limit past half the step budget ends the buy in that run, not after another', async () => {
        const stocked = shopReact([{ name: 'Iron arrow', count: 500, buyPrice: 3, id: 884 }]);
        // Lots take 12 ticks; one landing from tick 375 (half the budget) on costs 50 gp a unit, not 3.
        const slowThenDear: TimelineOptions['react'] = (a, s) => {
            const effect = stocked(a, s);
            if (a.type !== 'shopBuy' || !effect) return effect;
            const at = s.tick + 12;
            return now => {
                if (now.tick < at) return { ...now };
                const next = effect(now);
                if (at < 375) return next;
                const coins = next.inventory.find(i => i.name === 'Coins');
                return world(next)
                    .inv('Coins', (coins?.count ?? 0) - 47 * a.amount, { id: coins?.id })
                    .build();
            };
        };
        const r = await run(
            { item: 'Iron arrow', count: 400, minCount: 100, maxUnitPrice: 40 },
            slowThenDear,
            standing.inv('Coins', 5000).series(1),
        );
        expect(r.result.status).toBe('done');
        expect(r.result.stepRuns).toEqual({ trade: 1, finish: 1 });
        const got = r.result.inventoryDelta['Iron arrow'] ?? 0;
        // Only the last lot was charged 50.
        expect(r.result.inventoryDelta.Coins).toBe(-(3 * got + 47 * 10));
        expect(r.result.reason).toEndWith(`; short: Iron arrow ${got} of 400 (price)`);
    });

    test('a shop that closes as a lot arrives is reopened, not read as a price stop', async () => {
        let buys = 0;
        const ramp = rampingShop();
        const closesAfterProbe: TimelineOptions['react'] = (a, s) => {
            const effect = ramp?.(a, s);
            if (a.type !== 'shopBuy' || !effect || ++buys > 1) return effect;
            return t => {
                const bought = effect(t);
                return bought === t ? t : world(bought).shop(false).build();
            };
        };
        const r = await run({ ...ARROWS, count: 21, maxUnitPrice: 40 }, closesAfterProbe);
        expect(r.result.status).toBe('done');
        expect(r.result.stepRuns).toEqual({ trade: 2, finish: 1 });
        expect(r.result.inventoryDelta['Iron arrow']).toBe(21);
        expect(r.result.reason).not.toContain('short');
    });
});

describe('shop: preflight', () => {
    test('refuses a task with nothing to do', async () => {
        const r = await refusal(NPC);
        expect(r.status).toBe('failed');
        expect(r.reason).toBe('preflight: nothing to sell or buy');
    });

    test('refuses a shop in the Wilderness', async () => {
        const r = await refusal({ ...NPC, at: { x: 3185, z: 3600 }, buy: [{ item: 'Hammer', count: 1 }] });
        expect(r.reason).toBe('preflight: shop location (3185,3600) is in the Wilderness');
    });

    test('refuses a purchase with no coins and nothing to sell', async () => {
        const r = await refusal({ ...NPC, buy: [{ item: 'Hammer', count: 1 }] }, standing);
        expect(r.reason).toBe('preflight: cannot buy: no coins in inventory');
    });

    test('refuses a sale of an item not carried', async () => {
        const r = await refusal({ ...NPC, sell: [{ item: 'Bones' }] });
        expect(r.reason).toBe('preflight: cannot sell Bones: not in inventory');
    });

    test('refuses an item listed twice when one entry means all', async () => {
        const r = await refusal({ ...NPC, sell: [{ item: 'Logs', count: 1 }, { item: 'logs' }] });
        expect(r.reason).toBe('preflight: cannot sell logs: listed more than once and an entry has no count (all)');
    });

    test('refuses sales that add up to more than carried', async () => {
        const r = await refusal({
            ...NPC,
            sell: [
                { item: 'Logs', count: 2 },
                { item: 'Logs', count: 2 },
            ],
        });
        expect(r.reason).toBe('preflight: cannot sell 4 Logs: only 3 in inventory');
    });
});

describe('shop: guards', () => {
    test('low HP mid-trade closes the shop before eating, then the trip resumes where it stopped', async () => {
        // The shop must be closed by the time the guard eats, as the open shop hides the food.
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs', count: 2 }], buy: [{ item: 'Hammer', count: 1 }] },
            timeline: carrying.series(60, (w, i) => w.player({ hp: i >= 3 && i < 5 ? 3 : 10 })),
            react,
        });
        expect(r.result.status).toBe('done');
        const eat = r.sends.indexOf('Eat Shrimps');
        expect(r.sends.slice(0, eat).at(-1)).toBe(CLOSE);
        expect(r.sends.slice(eat)[1]).toBe(OPEN);
        expect(r.result.stepRuns).toMatchObject({ trade: 2, 'interrupt:low-hp': 1, finish: 1 });
    });

    test('a level-up dialog mid-trade is cleared and the trip carries on', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs' }] },
            timeline: carrying.series(30, (w, i) =>
                i >= 2 && i < 4 ? w.dialog({ options: ['Click here to continue'] }) : w,
            ),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toContain('continue dialog');
        expect(r.sends.at(-1)).toBe(CLOSE);
        expect(r.result.stepRuns).toEqual({ trade: 1, 'interrupt:dialog': 1, finish: 1 });
    });
});

describe('shop: an abort on the tick the packet lands resumes without repeating it', () => {
    const RESUMED = [OPEN, CLOSE, 'Eat Shrimps', OPEN, CLOSE];

    test('a counted sale is not made again, and the coins are right', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs', count: 1 }] },
            timeline: hurtOnLanding(carrying),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual(RESUMED.toSpliced(1, 0, 'sell Logs'));
        expect(r.result.reason).toBe('finish: all 1 trades made; coins received 4, spent 0');
        expect(logged(r)).toContain('sell Logs: 1 already sold before the step was cut off');
    });

    test('a sale of all that partly landed sells only the rest, and counts all the coins', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs' }] },
            timeline: hurtOnLanding(carrying),
            react,
        });
        expect(r.result.status).toBe('done');
        // One log left on the tick before the abort; the other two went in the resumed run.
        expect(sentAs(r, 'sell Logs')).toHaveLength(3);
        expect(r.result.inventoryDelta).toEqual({ Logs: -3, Shrimps: -1, Coins: 12 });
        expect(r.result.reason).toBe('finish: all 1 trades made; coins received 12, spent 0');
    });

    test('a counted sale that partly landed asks only for the rest', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs', count: 3 }] },
            timeline: hurtOnLanding(carrying),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(sentAs(r, 'sell Logs')).toHaveLength(3);
        expect(r.result.reason).toBe('finish: all 1 trades made; coins received 12, spent 0');
    });

    test('a purchase is not made again, and the coins spent are right', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] },
            timeline: hurtOnLanding(carrying),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual(RESUMED.toSpliced(1, 0, 'buy Hammer'));
        expect(r.result.reason).toBe('finish: all 1 trades made; coins received 0, spent 2');
        expect(r.result.inventoryDelta).toEqual({ Hammer: 1, Shrimps: -1, Coins: -2 });
        expect(logged(r)).toContain('buy Hammer: 1 already bought before the step was cut off');
    });

    test('a resumed trade is not price-checked again against the prices its own packets moved', async () => {
        let opens = 0;
        // The shop pays 4 for logs when first opened and 1 after: a re-check against minUnitPrice 4 would refuse.
        const dearer: TimelineOptions['react'] = (a, s) =>
            a.type === 'interactNpc' ? shopReact(LINES, { logs: ++opens === 1 ? 4 : 1 })(a, s) : react(a, s);
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs', count: 3, minUnitPrice: 4 }] },
            timeline: hurtOnLanding(carrying),
            react: dearer,
        });
        expect(r.result.status).toBe('done');
        expect(opens).toBe(2);
    });
});

describe('shop: the shop closing between trades', () => {
    test('a shop that is gone when the next trade starts is reopened and the run resumes', async () => {
        // The first purchase (price-limited, so on its own) lands on the tick the shop closes under the bot, so the
        // second trade finds it shut.
        let buys = 0;
        const closesAfterFirstBuy: TimelineOptions['react'] = (a: BotAction, s) => {
            const effect = react(a, s);
            if (a.type !== 'shopBuy' || !effect || ++buys > 1) return effect;
            return t => {
                const bought = effect(t);
                return bought === t ? t : world(bought).shop(false).build();
            };
        };
        const r = await simulate(shop, {
            params: {
                ...NPC,
                buy: [
                    { item: 'Hammer', count: 1, minCount: 1, maxUnitPrice: 5 },
                    { item: 'Pot', count: 1 },
                ],
            },
            timeline: carrying.series(60),
            react: closesAfterFirstBuy,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'buy Hammer', OPEN, 'buy Pot', CLOSE]);
        expect(r.result.stepRuns).toEqual({ trade: 2, finish: 1 });
        expect(r.result.reason).toBe('finish: all 2 trades made; coins received 0, spent 3');
    });
});

/**
 * The shop closes under the bot with its first sale in flight; `lands` says whether that sale went
 * through as it closed. Later opens (queued after this) show the shop again.
 */
const closesOnFirstSale = (lands: boolean): TimelineOptions['react'] => {
    let sales = 0;
    return (a, s) => {
        const effect = react(a, s);
        if (a.type !== 'shopSell' || ++sales > 1) return effect;
        return t =>
            world(lands && effect ? effect(t) : t)
                .shop(false)
                .build();
    };
};

describe('shop: the shop closing mid-sale', () => {
    // A closed shop lists no inventory, which once read as every unit sold: the run was done with logs unsold.
    for (const lands of [true, false]) {
        const what = lands ? 'that went through' : 'that did not land';
        test(`a counted sale cut off by a close ${what} is not done: the reopened shop gets the rest`, async () => {
            const r = await simulate(shop, {
                params: { ...NPC, sell: [{ item: 'Logs', count: 3 }] },
                timeline: carrying.series(1),
                react: closesOnFirstSale(lands),
            });
            expect(r.result.status).toBe('done');
            expect(r.result.reason).toBe('finish: all 1 trades made; coins received 12, spent 0');
            expect(r.result.inventoryDelta).toEqual({ Logs: -3, Coins: 12 });
            expect(r.sends).toEqual([OPEN, 'sell Logs', OPEN, ...Array(lands ? 2 : 3).fill('sell Logs'), CLOSE]);
            expect(r.result.stepRuns).toEqual({ trade: 2, finish: 1 });
        });

        test(`a sale of all cut off by a close ${what} is not done: the reopened shop gets the rest`, async () => {
            const r = await simulate(shop, {
                params: { ...NPC, sell: [{ item: 'Logs' }] },
                timeline: carrying.series(1),
                react: closesOnFirstSale(lands),
            });
            expect(r.result.status).toBe('done');
            expect(r.result.inventoryDelta).toEqual({ Logs: -3, Coins: 12 });
            expect(sentAs(r, 'sell Logs')).toHaveLength(lands ? 3 : 4);
        });
    }
});

/** The task's logs of its walks to the shopkeeper. */
const walkLogs = (r: Simulation) => logged(r).filter(m => String(m).startsWith('walk to Shop keeper'));

describe('shop: a shopkeeper out of reach', () => {
    const noRoute = { success: false, message: 'no route', reason: 'cant_reach' };
    const WALK = `walk to (${KEEPER.x}, ${KEEPER.z + 1})`;
    /** Five tiles from the shopkeeper; the first `refusals` opens find no route. */
    const unreachable = (refusals: number) => {
        let opens = 0;
        return new TimelineDriver(carrying.player({ at: { x: KEEPER.x, z: KEEPER.z - 4 } }).series(1), {
            react: walking(react),
            respond: a => (a.reason === OPEN && ++opens <= refusals ? noRoute : undefined),
        });
    };

    test('an open that cannot reach the shopkeeper walks to it, then opens again', async () => {
        const driver = unreachable(1);
        const r = await simulate(shop, { params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] }, driver });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, WALK, OPEN, 'buy Hammer', CLOSE]);
        expect(logged(r).slice(0, 2)).toEqual([
            'open shop failed (cant-reach): no route',
            'walk to Shop keeper (3212,3248) to open the shop: Arrived',
        ]);
    });

    test('the walk goes to the same-named NPC that trades, not a nearer one that does not', async () => {
        let opens = 0;
        const w = carrying
            .player({ at: { x: KEEPER.x, z: KEEPER.z - 4 } })
            .npc('Shop keeper', KEEPER.x, KEEPER.z - 3, { index: 3, options: ['Talk-to'] });
        const driver = new TimelineDriver(w.series(1), {
            react: walking(react),
            respond: a => (a.reason === OPEN && ++opens <= 1 ? noRoute : undefined),
        });
        const r = await simulate(shop, { params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] }, driver });
        expect(r.result.status).toBe('done');
        expect(walkLogs(r)[0]).toBe('walk to Shop keeper (3212,3248) to open the shop: Arrived');
        expect(r.sends[1]).toBe(WALK);
    });

    test('the walk goes to a reachable same-named trader, not a nearer unreachable one', async () => {
        let opens = 0;
        const w = carrying
            .player({ at: { x: KEEPER.x, z: KEEPER.z - 4 } })
            .npc('Shop keeper', KEEPER.x, KEEPER.z - 3, { index: 3, options: ['Talk-to', 'Trade'], reachable: false });
        const driver = new TimelineDriver(w.series(1), {
            react: walking(react),
            respond: a => (a.reason === OPEN && ++opens <= 1 ? noRoute : undefined),
        });
        const r = await simulate(shop, { params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] }, driver });
        expect(r.sends[1]).toBe(WALK);
        expect(walkLogs(r)[0]).toBe('walk to Shop keeper (3212,3248) to open the shop: Arrived');
    });

    test('three opens that cannot reach it fail the run, with a walk after each of the first two', async () => {
        const driver = unreachable(3);
        const r = await simulate(shop, { params: { ...NPC, buy: [{ item: 'Hammer', count: 1 }] }, driver });
        expect(r.result.reason).toBe('trade: cannot open shop via "Shop keeper": no route');
        // The second walk starts within reach of the first: nothing to send.
        expect(walkLogs(r)).toEqual([
            'walk to Shop keeper (3212,3248) to open the shop: Arrived',
            'walk to Shop keeper (3212,3248) to open the shop: Already at destination',
        ]);
        expect(r.sends).toEqual([OPEN, WALK, OPEN, OPEN]);
    });
});

describe('shop: a price check on a resume', () => {
    test('a trade cut off before its first packet landed is checked at the price the shop quotes now', async () => {
        let opens = 0;
        let sales = 0;
        // The first sale never lands; the shop pays 4 for logs when first opened and 1 after.
        const cheaper: TimelineOptions['react'] = (a, s) => {
            if (a.type === 'interactNpc') return shopReact(LINES, { ...PAYS, logs: ++opens === 1 ? 4 : 1 })(a, s);
            if (a.type === 'shopSell' && ++sales === 1) return undefined;
            return react(a, s);
        };
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs', count: 3, minUnitPrice: 4 }] },
            timeline: hurtOnLanding(carrying),
            react: cheaper,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('trade: shop pays 1 gp each for Logs, below minUnitPrice 4');
        expect(r.sends).toEqual([OPEN, 'sell Logs', CLOSE, 'Eat Shrimps', OPEN, CLOSE]);
        expect(r.result.inventoryDelta).toEqual({ Shrimps: -1 });
    });
});

/** Each sale whose number (from 1) is in `cut` closes the shop under the bot without landing; the rest go through. */
const closesOnSales = (cut: number[]): TimelineOptions['react'] => {
    let sales = 0;
    return (a, s) => (a.type === 'shopSell' && cut.includes(++sales) ? t => world(t).shop(false).build() : react(a, s));
};

describe('shop: trades cut off', () => {
    test('a trade cut off by the shop closing three times in a row fails the run', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs', count: 3 }] },
            timeline: carrying.series(1),
            react: closesOnSales([1, 2, 3]),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            'trade: sell Logs cut off 3 times in a row; last: shop-not-open: Shop closed with Logs x0 of 3 sold',
        );
        expect(r.sends).toEqual([OPEN, 'sell Logs', OPEN, 'sell Logs', OPEN, 'sell Logs']);
    });

    test('a trade made in between starts the count again', async () => {
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs', count: 1 }, { item: 'Shrimps' }] },
            timeline: carrying.series(1),
            react: closesOnSales([1, 2, 4, 5]),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('finish: all 2 trades made; coins received 5, spent 0');
        expect(sentAs(r, 'sell Logs')).toHaveLength(3);
        expect(sentAs(r, 'sell Shrimps')).toHaveLength(3);
    });

    test('a sale the inventory does not show is not made: the step runs again and sells what is held', async () => {
        let sales = 0;
        // The first sale empties the shop's list of the logs, but no log leaves the inventory.
        const unseen: TimelineOptions['react'] = (a, s) =>
            a.type === 'shopSell' && ++sales === 1
                ? t => ({ ...t, shop: { ...t.shop, playerItems: t.shop.playerItems.filter(i => i.name !== 'Logs') } })
                : react(a, s);
        const r = await simulate(shop, {
            params: { ...NPC, sell: [{ item: 'Logs' }] },
            timeline: carrying.series(1),
            react: unseen,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'sell Logs', CLOSE, OPEN, ...Array(3).fill('sell Logs'), CLOSE]);
        expect(r.result.inventoryDelta).toEqual({ Logs: -3, Coins: 12 });
        expect(logged(r)).toContain('sold Logs: Sold Logs x3; coins +0');
        expect(r.result.stepRuns).toEqual({ trade: 2, finish: 1 });
    });
});

describe('shop: a long trip', () => {
    test('trades that outlast the step budget finish over several runs of the step, none overrunning', async () => {
        const stock = [{ name: 'Air rune', count: 1000, buyPrice: 0 }];
        const opens = shopReact(stock);
        // Each Buy-10 lands 11 ticks after it is sent, inside the op's wait: a trade of 100 takes ~110 ticks.
        const slow: TimelineOptions['react'] = (a, s) => {
            const effect = opens(a, s);
            if (a.type !== 'shopBuy' || !effect) return effect;
            let waited = 0;
            return t => (++waited <= 10 ? { ...t } : effect(t));
        };
        const r = await simulate(shop, {
            // Price-limited, so bought a lot at a time: an unlimited buy sends all its packets together.
            params: {
                ...NPC,
                buy: Array.from({ length: 8 }, () => ({ item: 'Air rune', count: 100, minCount: 1, maxUnitPrice: 5 })),
            },
            timeline: carrying.series(1),
            react: slow,
        });
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ 'Air rune': 800 });
        // One run of the step could not have held the trip: it took longer than the step's budget.
        expect(r.driver.state().tick).toBeGreaterThan(Math.ceil((shop.stepTimeoutMs ?? 0) / TICK_MS));
        expect(r.result.stepRuns).toEqual({ trade: 3, finish: 1 });
        expect(logged(r).some(m => m.endsWith('the step runs again for the rest'))).toBe(true);
        // About 900 scripted ticks under ~80 effect overlays: ~1.5 s, which a loaded machine can push past bun's 5 s.
    }, 120_000);
});

/** Three lines, the first of them sold out. */
const emptyFirst = (minCount?: number) =>
    simulate(shop, {
        params: {
            ...NPC,
            buy: [
                { item: 'Tinderbox', count: 1, minCount },
                { item: 'Hammer', count: 2 },
                { item: 'Pot', count: 1 },
            ],
        },
        timeline: carrying.series(1),
        react,
    });

describe('shop: purchases sent together', () => {
    test('every item goes in one send with the close behind it', async () => {
        const r = await simulate(shop, {
            params: {
                ...NPC,
                buy: [
                    { item: 'Hammer', count: 5 },
                    { item: 'Pot', count: 12 },
                ],
            },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'buy Hammer', 'buy Pot', 'buy Pot', 'buy Pot', CLOSE]);
        expect(r.result.inventoryDelta).toEqual({ Hammer: 5, Pot: 12, Coins: -22 });
        expect(r.result.reason).toBe('finish: all 2 trades made; coins received 0, spent 22');
    });

    test('a shelf that runs out ends the run failed, with what comes after it bought', async () => {
        const r = await simulate(shop, {
            params: {
                ...NPC,
                patience: 0,
                buy: [
                    { item: 'Hammer', count: 8 },
                    { item: 'Pot', count: 1 },
                ],
            },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.reason).toBe(
            'trade: buy Hammer x8 failed (partial-fill, got 5): Bought Hammer x5 of 8 requested; 90 coins left',
        );
        expect(r.sends).toContain('buy Pot');
    });

    test('an empty first line hides none of the lines after it, and one nobody needs fails nothing', async () => {
        const all = await emptyFirst();
        expect(all.result.reason).toStartWith('trade: buy Tinderbox x1 failed (out-of-stock, got 0)');
        expect([...new Set(all.sends.filter(s => s.startsWith('buy')))]).toEqual(['buy Hammer', 'buy Pot']);
        expect((await emptyFirst(0)).result.status).toBe('done');
    });

    test('a line nobody restocks is no shelf to wait for', async () => {
        expect((await emptyFirst(0)).result.diagnostics).toBeUndefined();
    });

    test('a line that fails for its price still ends the visit', async () => {
        const r = await simulate(shop, {
            params: {
                ...NPC,
                buy: [
                    { item: 'Hammer', count: 1, maxUnitPrice: 0 },
                    { item: 'Pot', count: 1 },
                ],
            },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('failed');
        expect(r.sends).not.toContain('buy Pot');
    });
});

describe('shop: purchases sent together, cut off', () => {
    const params = {
        ...NPC,
        buy: [
            { item: 'Hammer', count: 5 },
            { item: 'Pot', count: 12 },
        ],
    };

    // What is left after the batch landed (no Hammers on the shelf, fewer coins and slots) would make a shorter batch.
    for (const [short, coins] of [
        ['stock', 100],
        ['coins', 22],
    ] as const) {
        test(`a resume with too little ${short} left for the first estimate buys nothing twice`, async () => {
            const r = await simulate(shop, {
                params,
                timeline: hurtOnLanding(carrying.inv('Coins', coins)),
                react,
            });
            expect(r.result.status).toBe('done');
            expect(r.sends.filter(s => s.startsWith('buy'))).toEqual(['buy Hammer', 'buy Pot', 'buy Pot', 'buy Pot']);
            expect(r.result.inventoryDelta).toEqual({ Hammer: 5, Pot: 12, Shrimps: -1, Coins: -22 });
            expect(r.result.reason).toBe('finish: all 2 trades made; coins received 0, spent 22');
        });
    }

    test('a resumed purchase of which nothing arrived is checked at the price the shop asks now', async () => {
        let opens = 0;
        const dearPot = LINES.map(l => (l.name === 'Pot' ? { ...l, buyPrice: 5 } : l));
        // The Pot packets never land, and the shop asks 5 for a pot from its second opening.
        const dearer: TimelineOptions['react'] = (a, s) => {
            if (a.type === 'interactNpc') return shopReact(++opens === 1 ? LINES : dearPot, PAYS)(a, s);
            if (a.type === 'shopBuy' && a.reason === 'buy Pot') return undefined;
            return react(a, s);
        };
        const r = await simulate(shop, {
            params: { ...NPC, buy: [params.buy[0]!, { item: 'Pot', count: 12, maxUnitPrice: 1 }] },
            timeline: hurtOnLanding(carrying),
            react: dearer,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('trade: shop asks 5 gp each for Pot, above maxUnitPrice 1');
        expect(r.sends.filter(s => s === 'buy Pot')).toHaveLength(3);
        expect(r.result.inventoryDelta).toEqual({ Hammer: 5, Shrimps: -1, Coins: -10 });
    });
});

describe('shop: a keeper of two shops', () => {
    test('`trade` picks the option, and without it the first Trade one is taken', async () => {
        const two = world()
            .player({ at: KEEPER })
            .npc('Razmire Keelgan', KEEPER.x, KEEPER.z + 1, {
                index: 4,
                options: ['Talk-to', 'Trade-General-Store', 'Trade-Builders-Store'],
            })
            .inv('Coins', 100);
        const opened = async (trade?: string) => {
            const r = await simulate(shop, {
                params: { npc: 'Razmire Keelgan', buy: [{ item: 'Hammer', count: 1 }], ...(trade && { trade }) },
                timeline: two.series(1),
                react,
            });
            const first = r.commands.find(c => c.type === 'send' && c.action.type === 'interactNpc');
            return first?.type === 'send' && first.action.type === 'interactNpc' ? first.action.optionIndex : undefined;
        };
        expect(await opened('^Trade-Builders-Store$')).toBe(3);
        expect(await opened()).toBe(2);
    });
});

describe('shop: what an Iron Man may not buy', () => {
    const JATIX = [
        { name: 'Vial', id: 229, count: 50 },
        { name: 'Pestle and mortar', id: 233, count: 3 },
        { name: 'Eye of newt', id: 221, count: 50 },
    ];
    const visit = (lines: typeof JATIX, item: string) =>
        simulate(shop, {
            params: { ...NPC, buy: [{ item, count: 1 }] },
            timeline: carrying.series(30),
            react: shopReact(lines, {}),
        });

    test('an item a player sold to the shop ends the run at once, the shop closed and nothing bought', async () => {
        const r = await visit([...JATIX, { name: 'Hammer', id: 2347, count: 5 }], 'Hammer');
        expect(r.result).toMatchObject({ status: 'failed', code: 'unstocked' });
        expect(r.sends.filter(s => s.startsWith('buy'))).toEqual([]);
        expect(r.sends.at(-1)).toBe(CLOSE);
        expect(r.sends.filter(s => s === OPEN)).toHaveLength(1);
    });

    test('nothing of the status left to risk fails the run, however little would have done', async () => {
        serverSum(1000);
        try {
            const r = await simulate(shop, {
                params: { ...NPC, buy: [{ item: 'Pestle and mortar', count: 1, minCount: 0 }] },
                timeline: carrying.series(30),
                react: (action, state) => {
                    const effect = shopReact(
                        JATIX.map(l => ({ ...l, buyPrice: 40 })),
                        {},
                    )(action, state);
                    const shopConfig = { buyMultiplier: 600, sellMultiplier: 1000, haggle: 10 };
                    return effect && (st => ({ ...effect(st), shop: { ...effect(st).shop, shopConfig } }));
                },
            });
            expect(r.result).toMatchObject({ status: 'failed', code: 'status-at-risk' });
            expect(r.sends.filter(s => s.startsWith('buy'))).toEqual([]);
        } finally {
            resetShopLedger();
        }
    });

    test('nor is it forgotten when a guard cuts the close and the shelf is empty after it', async () => {
        serverSum(1000);
        try {
            let closed: number | undefined;
            const r = await simulate(shop, {
                params: { ...NPC, patience: 0, buy: [{ item: 'Pestle and mortar', count: 1, minCount: 0 }] },
                timeline: carrying.inv('Shrimps', 5).series(1),
                stops: [{ kind: 'ticks', ticks: 200 }],
                react: (action, { tick }) => {
                    if (action.type === 'closeShop') closed ??= tick;
                    const again = closed !== undefined;
                    const lines = JATIX.map(l => ({ ...l, buyPrice: 40, count: again && l.id === 233 ? 0 : l.count }));
                    const effect = shopReact(lines, {})(action, world().build());
                    const shopConfig = { buyMultiplier: 600, sellMultiplier: 1000, haggle: 10 };
                    return st => {
                        const next = typeof effect === 'function' ? effect(st) : st;
                        const hurt = closed !== undefined && st.tick > closed && st.tick < closed + 4;
                        const s = world(next)
                            .player({ hp: hurt ? 3 : 10 })
                            .build();
                        return { ...s, shop: { ...s.shop, shopConfig } };
                    };
                },
            });
            expect(r.sends.filter(x => x === OPEN)).toHaveLength(2);
            expect(r.result).toMatchObject({ status: 'failed', code: 'status-at-risk' });
        } finally {
            resetShopLedger();
        }
    });

    test("a shelf players filled past the shop's own stock ends it the same way", async () => {
        const r = await visit([JATIX[0]!, { ...JATIX[1]!, count: 90 }, JATIX[2]!], 'Pestle and mortar');
        expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        expect(r.sends.filter(s => s.startsWith('buy'))).toEqual([]);
    });
});

const took = (r: Simulation) => r.driver.state().tick;
const bought = (r: Simulation) => r.sends.filter(s => s.startsWith('buy')).length;
const waits = (r: Simulation) => logged(r).filter(l => l.includes('waiting up to')).length;

describe('shop: a shelf players overfilled', () => {
    beforeEach(forgetSurplusWaits);
    /** Eyes of newt: 50 of the shop's own, a unit over them gone every 20 ticks. */
    const NEWT = 'Eye of newt';
    /** A shop with `over` too many on its shelf, which drain as in the game unless players `keepSelling`. */
    const overfilled =
        (over: number, keepSelling = false): NonNullable<TimelineOptions['react']> =>
        (action, state) => {
            if (action.type !== 'interactNpc') return shopReact([])(action, state);
            return s => {
                if (s.shop.isOpen) return s;
                const left = keepSelling ? over : Math.max(0, over - Math.floor(s.tick / 20));
                return world(s)
                    .shop([
                        { name: 'Vial', id: 229, count: 50 },
                        { name: 'Pestle and mortar', id: 233, count: 3 },
                        { name: NEWT, id: 221, count: 50 + left },
                    ])
                    .build();
            };
        };
    const buyNewt = (over: number, opts: { keepSelling?: boolean; from?: number; hurtAt?: number } = {}) =>
        simulate(shop, {
            params: { ...NPC, buy: [{ item: NEWT, count: 1 }] },
            timeline: carrying
                .tick(opts.from ?? 0)
                .series(600, (w, i) =>
                    w.player({ hp: opts.hurtAt !== undefined && i >= opts.hurtAt && i < opts.hurtAt + 2 ? 3 : 10 }),
                ),
            react: overfilled(over, opts.keepSelling),
        });

    test('waits for a surplus that is soon gone, the shop open, and buys', async () => {
        const r = await buyNewt(5);
        expect(r.result.status).toBe('done');
        expect([waits(r), bought(r)]).toEqual([1, 1]);
        expect(took(r)).toBeGreaterThan(90);
        expect(took(r)).toBeLessThan(110);
        expect(r.sends.filter(s => s === OPEN)).toHaveLength(1);
    });

    test('a normal shelf costs no tick', async () => {
        const plain = await buyNewt(0);
        expect(plain.result.status).toBe('done');
        expect(waits(plain)).toBe(0);
        expect(took(plain)).toBeLessThan(6);
    });

    test('one that takes too long is refused at once: 15 units are 300 ticks, 16 are not waited for', async () => {
        const r = await buyNewt(16, { keepSelling: true });
        expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        expect(waits(r)).toBe(0);
        expect(took(r)).toBeLessThan(6);
        expect(waits(await buyNewt(15))).toBe(1);
    });

    test('while others sell on it waits once, and a new run at the same shelf not again', async () => {
        const r = await buyNewt(3, { keepSelling: true });
        expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        expect([waits(r), bought(r)]).toEqual([1, 0]);
        expect(took(r)).toBeLessThan(75);
        const again = await buyNewt(3, { keepSelling: true, from: 100 });
        expect(again.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        expect(waits(again)).toBe(0);
        expect(took(again) - 100).toBeLessThan(6);
        expect(waits(await buyNewt(3, { keepSelling: true, from: 1100 }))).toBe(1);
    });

    test('low HP cuts the wait: the shop is closed for the bite, and the rest of the wait goes on', async () => {
        const r = await buyNewt(5, { hurtAt: 30 });
        expect(r.result.status).toBe('done');
        expect(r.sends.filter(s => s.startsWith('Eat'))).toHaveLength(1);
        expect(r.sends.indexOf(CLOSE)).toBeLessThan(r.sends.indexOf('Eat Shrimps'));
        expect([waits(r), bought(r)]).toEqual([2, 1]);
        expect(took(r)).toBeLessThan(110);
    });
});

const openings = (r: { sends: string[] }) => r.sends.filter(x => x === 'Trade Bob').length;

describe('shop: a sold-out line comes back', () => {
    /** Bob's, by its real layout: its rates are read from it. */
    const AXES = shopLayouts().find(l => l.name === 'axeshop')!;
    const PICK = { name: 'Bronze pickaxe', id: configId('obj', 'bronze_pickaxe')! };
    const bob = world()
        .player({ at: KEEPER })
        .npc('Bob', KEEPER.x, KEEPER.z + 1, { index: 4, options: ['Talk-to', 'Trade'] })
        .inv('Coins', 100);
    const axes = (pickaxes: number) =>
        AXES.stock.map(l => ({
            name: l.id === PICK.id ? PICK.name : `Axe ${l.id}`,
            id: l.id,
            count: l.id === PICK.id ? pickaxes : l.count,
            buyPrice: 1,
        }));
    /** The shop with its pickaxes at `shelf(tick)`. */
    const restocking =
        (shelf: (tick: number) => number): TimelineOptions['react'] =>
        (action, state) => {
            if (action.type === 'interactNpc')
                return s =>
                    s.shop.isOpen
                        ? s
                        : world(s)
                              .shop(axes(shelf(s.tick)), {}, "Bob's Brilliant Axes")
                              .build();
            return react(action, state);
        };
    const run = (shelf: (tick: number) => number, more: object = {}, count = 1) =>
        simulate(shop, {
            params: { npc: 'Bob', buy: [{ item: PICK.name, count }], ...more },
            timeline: bob.series(1),
            react: restocking(shelf),
        });

    test('one back within the patience is waited for at the counter and bought as it comes', async () => {
        const r = await run(t => (t >= 90 ? 1 : 0));
        expect(r.result.status).toBe('done');
        expect(r.driver.state().tick).toBeLessThan(100);
        expect(r.driver.state().shop.isOpen).toBe(false);
    });

    test('what stayed sold out is told with the shop and the time one takes, and nothing once it came', async () => {
        const soldOut = [{ shop: 'Bob', item: PICK.name, short: 1, each: expect.any(Number) }];
        const count = async (minCount?: number) => {
            const r = await simulate(shop, {
                params: {
                    npc: 'Bob',
                    buy: [{ item: PICK.name, count: 1, ...(minCount !== undefined && { minCount }) }],
                    patience: 0,
                },
                timeline: bob.series(100),
                react: restocking(() => 0),
            });
            return r.result;
        };
        expect(await count()).toMatchObject({ status: 'failed', diagnostics: { soldOut } });
        expect(await count(0)).toMatchObject({ status: 'done', diagnostics: { soldOut } });
        expect((await run(t => (t >= 90 ? 1 : 0))).result.diagnostics).toBeUndefined();
    });

    const OTHER_AXE = `Axe ${AXES.stock.find(l => l.id !== PICK.id)!.id}`;
    /** A visit to Bob for `buy`, with so many pickaxes on his shelf. */
    const visit = async (buy: object[], pickaxes = 0, coins = 100) => {
        const { result, sends } = await simulate(shop, {
            params: { npc: 'Bob', patience: 0, buy },
            timeline: bob.inv('Coins', coins).series(1),
            react: restocking(() => pickaxes),
        });
        return { ...result, sends };
    };

    /** Two lines, `count` of the other axe and `picks` pickaxes on the shelf at 9 coins each; sent purchases land unless `dead`. */
    const twoLines = (count: number, picks: number, dead: boolean, buy: object[]) => {
        const shelf = axes(picks).map(l =>
            l.name === OTHER_AXE ? { ...l, count, buyPrice: 9 } : { ...l, buyPrice: 9 },
        );
        return simulate(shop, {
            params: { npc: 'Bob', patience: 0, buy: buy.map(b => ({ count: 1, ...b })) },
            timeline: bob.series(1),
            react: (action, state) => {
                if (action.type === 'interactNpc')
                    return s => (s.shop.isOpen ? s : world(s).shop(shelf, {}, "Bob's Brilliant Axes").build());
                return dead && action.type === 'shopBuy' ? undefined : react(action, state);
            },
        });
    };

    describe('told of a visit to several lines', () => {
        const each = expect.any(Number);

        test('an empty line that is the last, behind one bought and the shop closed', async () => {
            const r = await visit([
                { item: OTHER_AXE, count: 1 },
                { item: PICK.name, count: 1 },
            ]);
            expect(r.sends.filter(s => s.startsWith('buy'))).toEqual([`buy ${OTHER_AXE}`]);
            expect(r).toMatchObject({
                status: 'failed',
                code: 'sold-out',
                diagnostics: { soldOut: [{ shop: 'Bob', item: PICK.name, short: 1, each }] },
            });
        });

        test('an empty line behind one that ends the run', async () => {
            const open = restocking(() => 0);
            const r = await simulate(shop, {
                params: {
                    npc: 'Bob',
                    buy: [
                        { item: OTHER_AXE, count: 1 },
                        { item: PICK.name, count: 1 },
                    ],
                },
                timeline: bob.series(1),
                // nothing of the first one ever arrives
                react: (action, state) => (action.type === 'shopBuy' ? undefined : open!(action, state)),
            });
            expect(r.result.reason).toContain(`buy ${OTHER_AXE} x1 failed (timeout`);
            expect(r.result.diagnostics?.soldOut).toMatchObject([{ item: PICK.name }]);
        });

        test('no shelf wait for a visit that another reason ended, though the empty line is told', async () => {
            const over = (await twoLines(5_000, 0, false, [{ item: OTHER_AXE }, { item: PICK.name }])).result;
            expect(over).toMatchObject({ status: 'failed', code: 'overstocked' });
            const late = (await twoLines(1, 0, true, [{ item: OTHER_AXE }, { item: PICK.name }])).result;
            expect(late.reason).toContain('timeout');
            for (const r of [over, late]) {
                expect(lacksIn(r.diagnostics)).toMatchObject([{ item: PICK.name }]);
                expect(lacksToWaitFor(r)).toEqual([]);
            }
            const bare = await visit([{ item: PICK.name, count: 1 }]);
            expect(lacksToWaitFor(bare)).toHaveLength(1);
            const dear = (await twoLines(1, 5, false, [{ item: PICK.name, maxUnitPrice: 5 }])).result;
            expect(dear.code).toBeUndefined();
            expect(lacksToWaitFor(dear)).toHaveLength(1);
        });

        test('a refusal that keeps the status is the one told, also behind a purchase that timed out', async () => {
            const { result } = await twoLines(5_000, 5, true, [{ item: PICK.name }, { item: OTHER_AXE }]);
            expect(result).toMatchObject({ status: 'failed', code: 'overstocked' });
            expect(result.diagnostics?.timedOut).toBeUndefined();
            expect(othersSpoiled(result)).toBe(true);
        });

        test('others spoiled it: a purchase that timed out, not one that failed otherwise', async () => {
            // nothing comes of a send, though the shelf shows some
            const late = (await twoLines(1, 5, true, [{ item: OTHER_AXE }])).result;
            expect(late).toMatchObject({ status: 'failed', diagnostics: { timedOut: true } });
            expect(late.code).toBeUndefined();
            expect(othersSpoiled(late)).toBe(true);
            // out of stock, and over its price
            const bare = await visit([{ item: PICK.name, count: 1 }]);
            const dear = (await twoLines(1, 5, false, [{ item: PICK.name, maxUnitPrice: 5 }])).result;
            for (const r of [bare, dear]) {
                expect(r.status).toBe('failed');
                expect(r.diagnostics?.timedOut).toBeUndefined();
                expect(othersSpoiled(r)).toBe(false);
            }
        });

        const TWO = [{ item: OTHER_AXE }, { item: PICK.name }];

        test('a refusal stands though the shop shut before the other line was bought, and its shelf is empty since', async () => {
            const layout = shopLayouts().find(l => l.name === 'magicshop')!;
            const [other, runes] = ['eye_of_newt', 'airrune'].map(o => configId('obj', o)!);
            const [title] = layout.titles.keys();
            // the shop as it is at every tick, over what the sends did to it before
            let open = false;
            let shut: number | undefined;
            let runesHeld = 0;
            const now = (s: BotWorldState): BotWorldState => {
                const lines = layout.stock.map(l => ({
                    ...l,
                    name: l.id === runes ? 'Air rune' : `Line ${l.id}`,
                    count: l.id !== other ? l.count : shut === undefined ? 5_000 : 0,
                    buyPrice: 1,
                }));
                const w = runesHeld ? world(s).inv('Air rune', runesHeld, { id: runes! }) : world(s);
                return (open ? w.shop(lines, {}, title) : w.shop(false)).build();
            };
            const r = await simulate(shop, {
                params: {
                    npc: 'Bob',
                    patience: 0,
                    buy: [
                        { item: `Line ${other}`, count: 1 },
                        { item: 'Air rune', count: 900 },
                    ],
                },
                timeline: bob.inv('Coins', 100_000).series(1),
                react: (action, { tick }) => {
                    if (action.type === 'interactNpc') open = true;
                    if (action.type === 'closeShop') open = false;
                    if (action.type === 'shopBuy') {
                        // an NPC's hit shuts the shop before anything of the first send is bought
                        if (shut === undefined) [open, shut] = [false, tick];
                        else if (tick > shut) runesHeld = Math.min(900, runesHeld + action.amount);
                    }
                    return now;
                },
            });
            expect(r.sends.filter(x => x === 'Trade Bob')).toHaveLength(2);
            expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
            expect(lacksToWaitFor(r.result)).toEqual([]);
        });

        test('a refusal does not outlive the purchase it was for: bought at the counter later, the other empty line is waited for', async () => {
            const layout = shopLayouts().find(l => l.name === 'magicshop')!;
            const [a, b, c] = ['eye_of_newt', 'airrune', 'mindrune'].map(o => configId('obj', o)!) as [
                number,
                number,
                number,
            ];
            const nameOf = (id: number) => (id === b ? 'Air rune' : `Line ${id}`);
            let open = false;
            let shut: number | undefined;
            const held = new Map<number, number>();
            // overstocked until the hit, then empty, and one back at tick 90
            const first = (tick: number) => (shut === undefined ? 5_000 : tick < 90 || held.has(a) ? 0 : 1);
            const now = (s: BotWorldState): BotWorldState => {
                const lines = layout.stock.map(l => ({
                    ...l,
                    name: nameOf(l.id),
                    count: l.id === a ? first(s.tick) : l.id === c ? 0 : l.count,
                    buyPrice: 1,
                }));
                let w = world(s);
                for (const [id, n] of held) w = w.inv(nameOf(id), n, { id });
                return (open ? w.shop(lines, {}, [...layout.titles.keys()][0]!) : w.shop(false)).build();
            };
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [a, b, c].map(id => ({ item: nameOf(id), count: id === b ? 900 : 1 })) },
                timeline: bob.inv('Coins', 100_000).series(1),
                react: (action, { tick }) => {
                    if (action.type === 'interactNpc') open = true;
                    if (action.type === 'closeShop') open = false;
                    if (action.type === 'shopBuy') {
                        if (shut === undefined) [open, shut] = [false, tick];
                        else if (tick > shut) {
                            const { id } = layout.stock[action.slot]!;
                            held.set(id, (held.get(id) ?? 0) + action.amount);
                        }
                    }
                    return now;
                },
            });
            expect([...held.keys()].toSorted()).toEqual([a, b].toSorted());
            expect(r.result).toMatchObject({ status: 'failed', code: 'sold-out' });
            expect(lacksToWaitFor(r.result)).toMatchObject([{ item: `Line ${c}` }]);
        });

        /** Betty's counter, asked for one `A`, 900 Air runes and one `C`: `shelf` says what lies there of A and C, `buys` what a send of a line does. */
        const [A, AIR, C] = ['eye_of_newt', 'airrune', 'mindrune'].map(o => configId('obj', o)!) as [
            number,
            number,
            number,
        ];
        const nameOf = (id: number) => (id === AIR ? 'Air rune' : `Line ${id}`);
        const atBettys = async (
            shelf: (id: number, tick: number, held: ReadonlyMap<number, number>) => number,
            buys: (id: number, tick: number) => 'sold' | 'shut',
            hurt: (tick: number, held: ReadonlyMap<number, number>) => boolean = () => false,
        ) => {
            const layout = shopLayouts().find(l => l.name === 'magicshop')!;
            const [title] = layout.titles.keys();
            const held = new Map<number, number>();
            let open = false;
            const now = (st: BotWorldState): BotWorldState => {
                const lines = layout.stock.map(l => ({
                    ...l,
                    name: nameOf(l.id),
                    count: l.id === A || l.id === C ? shelf(l.id, st.tick, held) : l.count,
                    buyPrice: 1,
                }));
                let w = world(st).player({ hp: hurt(st.tick, held) ? 3 : 10 });
                for (const [id, n] of held) w = w.inv(nameOf(id), n, { id });
                return (open ? w.shop(lines, {}, title) : w.shop(false)).build();
            };
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [A, AIR, C].map(id => ({ item: nameOf(id), count: id === AIR ? 900 : 1 })) },
                timeline: bob.inv('Shrimps', 5).inv('Coins', 100_000).series(1),
                stops: [{ kind: 'ticks', ticks: 600 }],
                react: (action, { tick }) => {
                    if (action.type === 'interactNpc') open = true;
                    if (action.type === 'closeShop') open = false;
                    if (action.type === 'shopBuy' && open) {
                        const { id } = layout.stock[action.slot]!;
                        if (buys(id, tick) === 'shut') open = false;
                        else held.set(id, (held.get(id) ?? 0) + action.amount);
                    }
                    return now;
                },
            });
            return { ...r, held };
        };

        test('a refused line bought in a later visit does not answer for the one the shop shuts on each time', async () => {
            // the runes shut it every time; A is overstocked in the first visit and sold in the last
            for (const from of [2, 3]) {
                let visits = 0;
                let last = -1;
                const r = await atBettys(
                    id => (id === C ? 1 : visits + 1 < from ? 5_000 : 300),
                    (id, tick) => {
                        if (id !== AIR) return 'sold';
                        if (tick !== last) visits++;
                        last = tick;
                        return 'shut';
                    },
                );
                expect(visits).toBe(3);
                expect(r.held.get(A)).toBe(1);
                expect(r.result.status).toBe('failed');
                expect(r.result.code).toBeUndefined();
                expect(r.result.reason).toContain('cut off 3 times');
            }
        });

        test('nor does one whose last unit lands as a guard cuts its purchase at the counter', async () => {
            let shut = false;
            let landed = Infinity;
            const r = await atBettys(
                (id, tick, held) => (id === C ? 0 : !shut ? 5_000 : tick < 90 || held.has(A) ? 0 : 1),
                (id, tick) => {
                    if (id === AIR && !shut) {
                        shut = true;
                        return 'shut';
                    }
                    if (id === A) landed = tick;
                    return 'sold';
                },
                tick => tick > landed && tick < landed + 3,
            );
            expect(r.sends.some(x => /eat/i.test(x))).toBe(true);
            expect(r.held.get(A)).toBe(1);
            expect(r.result).toMatchObject({ status: 'failed', code: 'sold-out' });
            expect(lacksToWaitFor(r.result)).toMatchObject([{ item: nameOf(C) }]);
        });

        test('a refusal at the counter stands though the shop will not close', async () => {
            const open = restocking(t => (t >= 40 ? 5_000 : 0));
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }] },
                timeline: bob.series(1),
                react: (action, state) => (action.type === 'closeShop' ? undefined : open!(action, state)),
            });
            expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        });

        test('no shelf wait for a run its phase ends as the shop closes, once another reason ended the visit', async () => {
            let closing = false;
            const open = restocking(() => 0);
            const full = Array.from({ length: 27 }, (_, i) => `Thing ${i}`).reduce(
                (w, n) => w.inv(n, 1, { id: 9_000 + Number(n.slice(6)) }),
                bob,
            );
            const r = await simulate(shop, {
                params: { npc: 'Bob', patience: 0, buy: TWO.toReversed().map(b => ({ count: 1, ...b })) },
                timeline: full.series(1),
                react: (action, state) => {
                    closing ||= action.type === 'closeShop';
                    return action.type === 'closeShop' ? undefined : open!(action, state);
                },
                externalStop: () => (closing ? 'phase until' : null),
            });
            expect(r.result.status).toBe('done');
            expect(lacksIn(r.result.diagnostics)).toMatchObject([{ item: PICK.name }]);
            expect(lacksToWaitFor(r.result)).toEqual([]);
        });

        test('all that is still wanted, and once the minimum arrived as a wish alone', async () => {
            const lack = async (minCount: number) =>
                (await visit([{ item: PICK.name, count: 5, minCount }], 2)).diagnostics?.soldOut;
            expect(await lack(3)).toEqual([{ shop: 'Bob', item: PICK.name, short: 3, each }]);
            expect(await lack(2)).toEqual([{ shop: 'Bob', item: PICK.name, short: 3, each, optional: true }]);
        });
    });

    test('a last one that another player took first is a sold-out shelf', async () => {
        let taken = false;
        const open = restocking(() => (taken ? 0 : 1));
        const r = await simulate(shop, {
            params: { npc: 'Bob', patience: 0, buy: [{ item: PICK.name, count: 1 }] },
            timeline: bob.series(1),
            react: (action, state) => {
                if (action.type !== 'shopBuy') return open!(action, state);
                taken = true;
                return s => world(s).shop(axes(0), {}, "Bob's Brilliant Axes").build();
            },
        });
        expect(r.result).toMatchObject({ status: 'failed', code: 'sold-out' });
        expect(r.result.diagnostics?.soldOut).toHaveLength(1);
    });

    test('one that came back and went to another player is waited for on, though the next is there already', async () => {
        const open = restocking(t => (t >= 90 ? 1 : 0));
        const buying = (text: string) => {
            let asked = 0;
            return simulate(shop, {
                params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }] },
                timeline: bob.series(1),
                react: (action, state) => {
                    if (action.type !== 'shopBuy' || asked++ > 0) return open!(action, state);
                    let at: number | undefined;
                    return s => {
                        at ??= s.tick;
                        const said = { type: 0, text, sender: '', tick: at, fromSelf: false };
                        return { ...s, gameMessages: [...s.gameMessages, said] };
                    };
                },
            });
        };
        const quicker = await buying('The shop has run out of stock.');
        expect(quicker.result.status).toBe('done');
        expect(quicker.driver.state().tick).toBeLessThan(120);
        // no wait brings coins or room
        for (const text of ["You don't have enough coins.", "You don't have enough inventory space."]) {
            const r = await buying(text);
            expect(r.result.status).toBe('failed');
            expect(lacksToWaitFor(r.result)).toEqual([]);
        }
    });

    test('one that comes back overstocked is refused as that, not as sold out', async () => {
        const r = await run(t => (t >= 40 ? 5_000 : 0));
        expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        expect(lacksToWaitFor(r.result)).toEqual([]);
    });

    test('a guard that cuts the wait leaves it on, with what is left of the patience', async () => {
        const hungry = bob.inv('Shrimps', 1);
        const r = await simulate(shop, {
            params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }] },
            timeline: hungry.series(400, (w, i) => w.player({ hp: i >= 40 && i < 43 ? 3 : 10 })),
            react: restocking(t => (t >= 120 ? 1 : 0)),
        });
        expect(r.sends.some(x => /eat/i.test(x))).toBe(true);
        expect(r.result.status).toBe('done');
        expect(r.driver.state().tick).toBeLessThan(135);
    });

    test('a guard that cuts the last tick of the patience ends the wait', async () => {
        for (let cut = 196; cut <= 206; cut++) {
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }] },
                timeline: bob
                    .inv('Shrimps', 1)
                    .series(400, (w, i) => w.player({ hp: i >= cut && i < cut + 3 ? 3 : 10 })),
                react: restocking(() => 0),
                stops: [{ kind: 'ticks', ticks: 300 }],
            });
            expect({ cut, code: r.result.code }).toEqual({ cut, code: 'sold-out' });
        }
    });

    test('the last one landing as a guard cuts the last tick of the patience is bought', async () => {
        for (let back = 196; back <= 204; back++) {
            let sent = Infinity;
            const open = restocking(t => (t >= back ? 1 : 0));
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }] },
                timeline: bob.inv('Shrimps', 1).series(1),
                react: (action, state) => {
                    if (action.type !== 'shopBuy') return open!(action, state);
                    sent = Math.min(sent, state.tick);
                    return s => {
                        const lands = s.tick > sent;
                        const hurt = lands && s.tick < sent + 3;
                        const w = world(s).player({ hp: hurt ? 3 : 10 });
                        return (lands ? w.inv(PICK.name, 1, { id: PICK.id }) : w).build();
                    };
                },
                stops: [{ kind: 'ticks', ticks: 400 }],
            });
            expect({ back, status: r.result.status }).toEqual({ back, status: sent < Infinity ? 'done' : 'failed' });
        }
    });

    test('an owner the account stole from is not spoken to, by the task or by the open itself', async () => {
        class Thief extends TimelineDriver {
            asked = 0;
            constructor(private readonly unknown: number) {
                super(bob.series(400), { react: restocking(() => 1) });
            }
            override robbed(owner: string) {
                return owner === 'Bob' && ++this.asked > this.unknown;
            }
        }
        const params = { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }], patience: 0 };
        const known = await simulate(shop, { params, driver: new Thief(0) });
        expect(known.result.reason).toContain('Bob remembers a theft');
        expect(known.sends).toEqual([]);
        // found out between the start and the counter
        const late = await simulate(shop, { params, driver: new Thief(1) });
        expect(late.result.status).toBe('failed');
        expect(late.sends.filter(x => x === 'Trade Bob')).toHaveLength(0);
    });

    /** The shop opened before the hit is shut by it; one opened later stays. */
    const hit = (shelf: (tick: number) => number, timeline: BotWorldState[], patience = 200) => {
        const open = restocking(shelf);
        return simulate(shop, {
            params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }], patience },
            timeline,
            react: (action, state) => {
                const effect = open?.(action, state);
                if (action.type !== 'interactNpc' || state.tick >= 40) return effect;
                return s => (s.tick < 40 && typeof effect === 'function' ? effect(s) : s);
            },
        });
    };
    const struck = (until: number) =>
        bob.series(400, (w, i) => (i < 40 || i > until ? w : w.player({ inCombat: true, lastDamageTick: i })));

    describe('shut under the bot by a hit at tick 40', () => {
        test('it opens it again once nobody attacks, and waits on', async () => {
            const r = await hit(t => (t >= 120 ? 1 : 0), struck(50));
            expect(r.result.status).toBe('done');
            expect(openings(r)).toBe(2);
            expect(r.driver.state().tick).toBeLessThan(130);
        });

        test('under an attack that goes on it does not: the run fails as sold out', async () => {
            const r = await hit(t => (t >= 120 ? 1 : 0), struck(400));
            expect(r.result.status).toBe('failed');
            expect(openings(r)).toBe(1);
            expect(r.driver.state().tick).toBeLessThan(120);
        });

        test('the patience counts over the two openings', async () => {
            const r = await hit(() => 0, struck(45), 100);
            expect(r.result.status).toBe('failed');
            expect(r.driver.state().tick).toBeLessThan(125);
        });
    });

    test('the time spent waiting for an attacker to leave counts though a guard cuts it', async () => {
        const ends: number[] = [];
        for (const cut of [true, false]) {
            const open = restocking(() => 0);
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }], patience: 150 },
                timeline: bob.inv('Shrimps', 5).series(400, (w, i) => {
                    const under = i < 40 || i > 85 ? w : w.player({ inCombat: true, lastDamageTick: i });
                    return under.player({ hp: cut && i >= 80 && i < 83 ? 3 : 10 });
                }),
                react: (action, state) => {
                    const effect = open!(action, state);
                    if (action.type !== 'interactNpc' || state.tick >= 40) return effect;
                    return s => (s.tick < 40 && typeof effect === 'function' ? effect(s) : s);
                },
            });
            expect(r.result.code).toBe('sold-out');
            ends.push(r.driver.state().tick);
        }
        // forty ticks had passed under attack before the cut
        expect(ends[0]! - ends[1]!).toBeLessThan(20);
    });

    test('a wait longer than a step goes on in the next one', async () => {
        const r = await run(t => (t >= 640 ? 1 : 0), { patience: 700 });
        expect(r.result.status).toBe('done');
        expect(r.driver.state().tick).toBeLessThan(660);
    });

    test('the run ends once the patience is over, and at once with none', async () => {
        const gone = await run(() => 0);
        expect(gone.result.reason).toContain('buy Bronze pickaxe x1 failed (out-of-stock, got 0)');
        expect(gone.result.code).toBe('sold-out');
        expect(gone.driver.state().tick).toBeGreaterThan(195);
        expect(gone.driver.state().tick).toBeLessThan(215);
        const none = await run(() => 0, { patience: 0 });
        expect(none.driver.state().tick).toBeLessThan(10);
    });

    test('nothing is waited for that the shelf cannot have in time, nor past the minCount', async () => {
        // 100 ticks a pickaxe: three take 300
        const three = await run(() => 0, {}, 3);
        expect(three.result.status).toBe('failed');
        expect(three.driver.state().tick).toBeLessThan(20);
        const enough = await run(() => 1, { buy: [{ item: PICK.name, count: 3, minCount: 1 }] });
        expect(enough.result.status).toBe('done');
        expect(enough.driver.state().tick).toBeLessThan(20);
    });

    test('a line with a patience of its own is not waited for beyond it', async () => {
        const near = await run(() => 0, { buy: [{ item: PICK.name, count: 1, patience: 50 }] });
        expect(near.result).toMatchObject({ status: 'failed', code: 'sold-out' });
        expect(near.driver.state().tick).toBeLessThan(60);
        expect(near.driver.state().shop.isOpen).toBe(false);
    });

    test('a line others take each refill of is given up at its own patience, not at the last of the purchase', async () => {
        // one is back in 100 ticks: the line may have it in time, so the wait begins
        const taken = await run(() => 0, { buy: [{ item: PICK.name, count: 1, patience: 120 }] });
        expect(taken.result).toMatchObject({ status: 'failed', code: 'sold-out' });
        expect(taken.driver.state().tick).toBeGreaterThan(115);
        expect(taken.driver.state().tick).toBeLessThan(135);
        expect(taken.driver.state().shop.isOpen).toBe(false);
    });

    test('a full shelf costs no tick more for the patience', async () => {
        const [patient, not] = [await run(() => 5), await run(() => 5, { patience: 0 })];
        expect(patient.result.status).toBe('done');
        expect(patient.driver.state().tick).toBe(not.driver.state().tick);
        expect(patient.sends).toEqual(not.sends);
    });
});
