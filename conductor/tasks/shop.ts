import { closeShop, pickShopkeeper, robbedText, SURPLUS_WAIT_TICKS, withShop } from '../actions/shop';
import { timedOutAdvancing, walkTo, walkToSeen } from '../actions/walk';
import { log, type Op } from '../core/op';
import { refuseOverdraw } from '../lib/preflight';
import { shopLayouts } from '../lib/shop-stock';
import { defineTask } from '../lib/task';
import { countItems, exactName } from '../lib/util';
import { isInWilderness } from '../lib/wilderness';
import {
    CUT_OFFS,
    FAIL_LIMIT,
    OPEN_FAILS,
    SILENT,
    STALE_CLOSE_FAILS,
    STEP_TIMEOUT_MS,
    WALK_FAILS,
} from './shop/limits';
import { Params } from './shop/params';
import { COINS, tradesOf } from './shop/trades';
import { performRemaining, PRICE_NOTE } from './shop/trading';
import {
    type Ctx,
    failures,
    newVisit,
    nextTrade,
    outstanding,
    shortfalls,
    soldOutEnd,
    tradeOption,
    verdict,
} from './shop/visit';

const WALK_TOLERANCE = 3;
/** How close bot.openShop walks to the shopkeeper before trading, as the walk after a cant-reach does. */
const KEEPER_WALK_TOLERANCE = 2;
/** Farther than this from `at` and the shopkeeper is probably not loaded or reachable. */
const AT_REACH = 8;

/**
 * Stopgap until the openShop op walks to the shopkeeper itself, as bot.openShop does before trading:
 * walks (the walkTo op) to within KEEPER_WALK_TOLERANCE of the shopkeeper named `npc` that openShop
 * would trade with (pickShopkeeper), opening the doors on the way, which the client's pathing of the
 * op's Trade click does not.
 */
function* walkToKeeper(ctx: Ctx): Op<void> {
    const name = exactName(ctx.params.npc);
    const keeper = pickShopkeeper(ctx.state().nearbyNpcs, name);
    if (!keeper) {
        yield* log(`no ${ctx.params.npc} in view to walk to; the next open tries again from here`);
        return;
    }
    const r = yield* walkToSeen(ctx, keeper, KEEPER_WALK_TOLERANCE);
    yield* log(`walk to ${keeper.name} (${keeper.x},${keeper.z}) to open the shop: ${r.message}`);
}

export default defineTask({
    name: 'shop',
    description:
        'Sells inventory items to a shop, then buys from it. ' +
        'It walks to `at` if given, opens the shop via the shopkeeper `npc` and closes it; done when every trade is made. Sells first so a run funds its own purchases. Only trades with a shop this run opened. ' +
        'Fails (no looping) if the shop has no stock, coins run out, or it will not buy an item; the reason reports coins received. A sold-out line does not keep it from the ones after it: they are bought first. A purchase with a `minCount` is made once that many arrived; with `maxUnitPrice` it also stops at that price.',
    rules: [
        'Needs at least one sell or buy; with nothing to sell it needs coins in the inventory. A shop in the Wilderness (`at`) is refused.',
        'The shop of an East Ardougne market owner is refused while he remembers a theft from his stall (the Baker 1,500 ticks, anew at a login): he would call the guards.',
        'Every `sell` item must be in the inventory, and its counts together (an entry without `count` means all) must not exceed what is held: an item listed twice needs a `count` on each entry.',
    ],
    outcomes: {
        'pack-full': 'The pack had no slot for the first purchase: nothing was sold or bought.',
        'sold-out': 'The shelf had too few of an item: the trades after it were made, then the run failed.',
        'price-stop': 'Done with `minCount` bought: a purchase stopped at its `maxUnitPrice`.',
        unstocked: 'The shop has the item only because a player sold it: buying it ends an Iron Man account.',
        overstocked: `Players filled the shelf past the shop's own stock: the lower price counts against an Iron Man account. It falls back by itself, and is waited for once when that takes at most ${SURPLUS_WAIT_TICKS} ticks.`,
        'status-at-risk':
            'What others may sell to the shelf before the purchase lands could end the status of an Iron Man account that has saved much already. A route stops for it, for good.',
        'status-in-doubt':
            'What earlier purchases saved is not known, and the server gave no answer while the task waited: nothing was bought, as it could end the status of an Iron Man account. Try again.',
    },
    spots: ['Example: `npc` "Bob", `at` {x:3232,z:3203}.', 'Shops and their npcs are in learnings/shops.md.'],
    params: Params,
    memory: newVisit,
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,
    diagnostics: ctx => ({ diagnostics: shortfalls(ctx) }),

    preflight(ctx) {
        const { sell: sells, buy: buys, at } = ctx.params;
        if (sells.length + buys.length === 0) return 'nothing to sell or buy';
        const over = buys.find(b => (b.minCount ?? 0) > b.count);
        if (over) return `buy ${over.item}: minCount ${over.minCount} is above count ${over.count}`;
        if (at && isInWilderness(0, at.x, at.z)) return `shop location (${at.x},${at.z}) is in the Wilderness`;
        if (ctx.robbed(ctx.params.npc.replace(/[\^$]/g, ''))) return robbedText(ctx.params.npc);
        // read here and not with the shop open: it takes a moment, once
        if (buys.length) shopLayouts();
        const s = ctx.state();
        if (sells.length === 0 && countItems(s, COINS) === 0) return 'cannot buy: no coins in inventory';
        return refuseOverdraw(sells, s, 'sell');
    },

    steps: [
        {
            // openShop accepts any open shop, so never trade with one this run did not open: between
            // steps a shop is open only when it was left so (a close that failed, or one from before).
            // The engine's run-start close takes one left by an earlier run; this step is for one left
            // open mid-run.
            name: 'close-stale-shop',
            when: ctx => ctx.state().shop.isOpen,
            *run(ctx) {
                const r = yield* closeShop(ctx);
                if (r.ok) {
                    STALE_CLOSE_FAILS.clear(ctx);
                    return;
                }
                return STALE_CLOSE_FAILS.missWith(ctx, `cannot close a shop left open: ${r.message}`);
            },
        },
        {
            name: 'walk-to-shop',
            when: ctx => {
                const { at } = ctx.params;
                if (!at || ctx.state().shop.isOpen || !nextTrade(ctx)) return false;
                const otherFloor = at.level !== undefined && ctx.state().player?.level !== at.level;
                return otherFloor || ctx.distanceTo(at.x, at.z) > AT_REACH;
            },
            *run(ctx) {
                const { at } = ctx.params;
                // Narrowing only: when() guarantees it.
                if (!at) return;
                const before = ctx.distanceTo(at.x, at.z);
                const r = yield* walkTo(ctx, at.x, at.z, WALK_TOLERANCE, { level: at.level });
                if (r.ok) {
                    WALK_FAILS.clear(ctx);
                    return;
                }
                // Out of ticks but nearer: the next run walks on, and it is no failure.
                if (timedOutAdvancing(r, before, ctx.distanceTo(at.x, at.z))) {
                    yield* log(`walk to shop (${at.x},${at.z}) not there yet: ${r.message}`);
                    return;
                }
                yield* log(`walk to shop (${at.x},${at.z}) failed: ${r.message}`);
                return WALK_FAILS.missWith(ctx, `cannot walk to shop (${at.x},${at.z}): ${r.message}`);
            },
        },
        {
            // Open, the remaining trades and the close are one step, so whatever cancels it (a guard, a
            // stop, the step budget) closes the shop on the way out: an open shop hides the inventory the
            // low-HP guard would eat from. An aborted step resumes at the first trade not yet made, less
            // what of it already landed (`inFlight`); so does a run that stopped after
            // TRADE_STEP_YIELD_TICKS, or whose trade was cut off by the shop closing.
            name: 'trade',
            when: ctx => !!nextTrade(ctx) || ctx.memory.waiting,
            *run(ctx) {
                const stepStart = ctx.state().tick;
                const trip = yield* withShop(
                    ctx,
                    exactName(ctx.params.npc),
                    performRemaining(ctx, stepStart),
                    tradeOption(ctx),
                );
                if (!trip.ok) {
                    yield* log(`open shop failed (${trip.reason}): ${trip.message}`);
                    if (!trip.closed.ok) yield* log(`a shop may be left open after it: ${trip.closed.message}`);
                    const failed = OPEN_FAILS.missWith(
                        ctx,
                        `cannot open shop via "${ctx.params.npc}": ${trip.message}`,
                    );
                    if (failed) return failed;
                    // Stopgap until the openShop op walks itself: a shopkeeper behind a door is out of the
                    // client's reach.
                    if (trip.reason === 'cant-reach') yield* walkToKeeper(ctx);
                    return;
                }
                OPEN_FAILS.clear(ctx);
                const ending = trip.value;
                if (!trip.closed.ok) yield* log(`could not close the shop: ${trip.closed.message}`);
                if (ending?.kind === 'cut-off') {
                    const failed = CUT_OFFS.missWith(
                        ctx,
                        `${ending.what} cut off ${FAIL_LIMIT} times in a row; last: ${ending.message}`,
                    );
                    return failed && (verdict(ctx) ?? failed);
                }
                if (ending?.kind === 'fail') return verdict(ctx) ?? { fail: ending.fail };
                // The shop modal hides the inventory, so a shop that stays open is a failure.
                if (!trip.closed.ok)
                    return verdict(ctx) ?? { fail: `cannot close the shop after trading: ${trip.closed.message}` };
                if (!nextTrade(ctx) && !ctx.memory.waiting && outstanding(ctx).length) return soldOutEnd(ctx);
            },
        },
        {
            name: 'finish',
            when: ctx => !nextTrade(ctx) && !ctx.memory.waiting,
            run: ctx => {
                // a step cut off behind its last trade, or a refusal of an earlier visit that stands
                if (outstanding(ctx).length || failures(ctx).length) return soldOutEnd(ctx);
                const short = ctx.memory.short.length ? `; short: ${ctx.memory.short.join(', ')}` : '';
                return {
                    done: `all ${tradesOf(ctx.params).length} trades made; coins received ${ctx.memory.coinsReceived}, spent ${ctx.memory.coinsSpent}${short}`,
                    ...(ctx.memory.short.some(s => s.endsWith(PRICE_NOTE)) && { code: 'price-stop' }),
                };
            },
        },
    ],
});
