import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import { CLEANUP_CLOSE_WAIT_TICKS } from '../actions/modal';
import {
    buy,
    type BuyResult,
    CLOSE_SHOP_WAIT_TICKS,
    closeShop,
    OPEN_SHOP_WAIT_TICKS,
    openShop,
    pickShopkeeper,
    SHOP_DEADLINE_TICKS,
    sell,
    buyAll,
    SURPLUS_WAIT_TICKS,
    robbedText,
    withShop,
} from '../actions/shop';
import { messageCursor, systemMessagesSince } from '../actions/messages';
import { timedOutAdvancing, WALK_MAX_TICKS, walkTo } from '../actions/walk';
import { log, type Op, wait } from '../core/op';
import { stacks } from '../lib/packs';
import { isAttacked } from '../lib/interrupts';
import { refuseOverdraw } from '../lib/preflight';
import { isInWilderness } from '../lib/wilderness';
import { matcher, patternParam } from '../lib/spot';
import type { PurchaseEnd, ShelfLack } from '../lib/restock';
import { refillTicks, shopLayouts } from '../lib/shop-stock';
import { PATIENCE_TICKS } from '../lib/shops';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { countItems, exactName, INVENTORY_SLOTS, TICK_MS } from '../lib/util';

const COINS = /^coins$/i;
const WALK_TOLERANCE = 3;
/** How close bot.openShop walks to the shopkeeper before trading, as the walk after a cant-reach does. */
const KEEPER_WALK_TOLERANCE = 2;
/** Farther than this from `at` and the shopkeeper is probably not loaded or reachable. */
const AT_REACH = 8;
/**
 * Consecutive failures of one kind before the task fails, each its own streak: failed walks to the
 * shop (not one that ran out of ticks nearer it, timedOutAdvancing); failed closes of a shop left
 * open; trade step runs whose open failed; and trade step runs that ended with a trade cut off,
 * unfinished, by the shop closing under it (or by a sale the inventory did not show), which a
 * finished trade resets.
 */
const FAIL_LIMIT = 3;
/**
 * The most units one send of a price-limited buy (`minCount` with `maxUnitPrice`) asks for, so the price
 * is looked at again after at most this many: one Buy-10 packet. Its first send asks for one unit, which
 * shows what the shop charges now before more is committed.
 */
const PRICE_CHUNK = 10;
/** Walks to a far shop outlast the engine's default step timeout. */
const STEP_TIMEOUT_MS = 300_000;
/**
 * One failed open changes nothing the watchdog sees: the open's wait, withShop's close (a late-open
 * wait and a second try), and for a can't-reach the walk to the keeper (walkToKeeper).
 */
const OPEN_SILENT_TICKS = OPEN_SHOP_WAIT_TICKS + 2 * CLEANUP_CLOSE_WAIT_TICKS + 1 + WALK_MAX_TICKS;
const WALK_FAILS = failStreak({ name: 'walkFails', limit: FAIL_LIMIT, worstTicks: WALK_MAX_TICKS });
const OPEN_FAILS = failStreak({ name: 'openFails', limit: FAIL_LIMIT, worstTicks: OPEN_SILENT_TICKS });
const STALE_CLOSE_FAILS = failStreak({
    name: 'staleCloseFails',
    limit: FAIL_LIMIT,
    worstTicks: CLOSE_SHOP_WAIT_TICKS,
});
// A cut-off step run: the open, a trade that ran to its deadline, the close. A ceiling: a trade that runs to its deadline
// with no inventory change fails as a partial fill instead, so a cut-off that counts here is shorter than this.
const CUT_OFFS = failStreak({
    name: 'cutOffs',
    limit: FAIL_LIMIT,
    worstTicks: OPEN_SHOP_WAIT_TICKS + SHOP_DEADLINE_TICKS + CLOSE_SHOP_WAIT_TICKS,
});
/** An attacker who shut the shop during the wait gets this long to be beaten or to lose interest; then the run fails as sold out. */
const SHUT_WAIT_TICKS = 60;
/** The most a plan may ask for: the scarcest items a route cannot do without are back in 1,000. */
const MAX_PATIENCE_TICKS = 1050;
/** The watchdog outlasts every fail streak, so the task's own reason surfaces and not `stuck`. */
const SILENT = [
    WALK_FAILS,
    OPEN_FAILS,
    STALE_CLOSE_FAILS,
    CUT_OFFS,
    // the wait for an overfull shelf, then a trade that buys nothing
    OPEN_SHOP_WAIT_TICKS + SURPLUS_WAIT_TICKS + SHOP_DEADLINE_TICKS + CLOSE_SHOP_WAIT_TICKS,
    // the wait for a sold-out one
    OPEN_SHOP_WAIT_TICKS + MAX_PATIENCE_TICKS + SHOP_DEADLINE_TICKS + CLOSE_SHOP_WAIT_TICKS,
];
/**
 * The trade step starts no further trade once it has run this long, half its tick budget, and runs
 * again for the rest (closing and reopening the shop; the resume state is in memory). One trade can
 * take SHOP_DEADLINE_TICKS and more, so a long list of them would otherwise overrun the step.
 */
const TRADE_STEP_YIELD_TICKS = Math.floor(Math.ceil(STEP_TIMEOUT_MS / TICK_MS) / 2);

const Params = z.object({
    npc: z
        .string()
        .min(1)
        .describe(
            'The shopkeeper to trade with, by exact name (whole name, case-insensitive, not a regex): "Shop keeper", "Bob".',
        ),
    trade: patternParam(
        'The option that opens the shop, for a keeper of two: `^Trade-Builders-Store$`. Default the first Trade option.',
    ).optional(),
    at: z
        .object({
            x: z.number().describe('World tile x (east-west) of the shop.'),
            z: z.number().describe('World tile z (north-south) of the shop.'),
            level: z
                .number()
                .int()
                .min(0)
                .max(3)
                .optional()
                .describe('Floor of the shop, 0 the ground. Without it the walk keeps to the floor the bot is on.'),
        })
        .optional()
        .describe("Walk here first (the shop's world tile coordinates). Omit when already standing in the shop."),
    sell: z
        .array(
            z.object({
                item: z
                    .string()
                    .min(1)
                    .describe('The inventory item to sell, by its exact name (whole name, case-insensitive).'),
                count: z
                    .number()
                    .int()
                    .positive()
                    .optional()
                    .describe('How many to sell; omit to sell all of that item.'),
                minUnitPrice: z
                    .number()
                    .int()
                    .nonnegative()
                    .optional()
                    .describe(
                        "Checks the shop's current (opening) unit price and fails the run if it is lower or the item is not quoted; prices shift with stock over a multi-unit trade.",
                    ),
            }),
        )
        .default([])
        .describe('Inventory items to sell.'),
    buy: z
        .array(
            z.object({
                item: z
                    .string()
                    .min(1)
                    .describe('The shop item to buy, by its exact name (whole name, case-insensitive).'),
                count: z
                    .number()
                    .int()
                    .positive()
                    .describe(
                        'How many to buy. The task fails if the shop stocks fewer, the coins run short or the inventory fills (unless `minCount` arrived); the reason says how many arrived.',
                    ),
                minCount: z
                    .number()
                    .int()
                    .nonnegative()
                    .optional()
                    .describe(
                        `Enough to go on with: a purchase that stops short of \`count\` with at least this many arrived counts as made (0: take what there is, even nothing). With \`maxUnitPrice\` it buys ${PRICE_CHUNK} or fewer at a time and stops at that price. At most \`count\`; omit to need all of \`count\`.`,
                    ),
                maxUnitPrice: z
                    .number()
                    .int()
                    .nonnegative()
                    .optional()
                    .describe(
                        `Fails the run if the shop's opening quote is higher or the item is not stocked. With \`minCount\` it is also a stop: no more is bought once the quote, or what the last lot really cost per unit, is higher (the price may pass it within one lot of ${PRICE_CHUNK}). Without \`minCount\` only the opening quote is checked.`,
                    ),
                patience: z
                    .number()
                    .int()
                    .min(0)
                    .max(MAX_PATIENCE_TICKS)
                    .optional()
                    .describe(
                        'Wait no longer than this for the line, whatever `patience` says for all: another shop is near.',
                    ),
            }),
        )
        .default([])
        .describe('Shop items to buy.'),
    patience: z
        .number()
        .int()
        .min(0)
        .max(MAX_PATIENCE_TICKS)
        .default(PATIENCE_TICKS)
        .describe(
            'Ticks to wait at the open shop, once everything else is bought, for a sold-out line that is short of `minCount` (else of `count`): bought as it comes back. No tick is waited for one that would take longer than this with nobody else buying. 0: never.',
        ),
});

type ShopParams = z.infer<typeof Params>;
const tradeOption = (ctx: Ctx) => (ctx.params.trade === undefined ? undefined : matcher(ctx.params.trade));
/**
 * The baseline of the trades under way: the first one's index, the coins the inventory held before their first
 * send, and each one's item count then, in trade order (one trade, or the purchases sent together).
 */
type Baseline = { tradeIndex: number; coins: number; held: number[] };
interface SoldOut {
    trade: BuyTrade;
    /** What the inventory held of it before the purchase. */
    held: number;
    failure: string;
    /** As Failure.timedOut. */
    timedOut: boolean;
    /** What it was short of as the wait began, and the ticks waited as a unit last came back. */
    wait?: { short: number; cameAt: number };
}
interface ShopMemory {
    /** How many of the task's trades (see `tradesOf`) have gone through, in order. */
    tradesMade: number;
    /** Coins gained by selling and lost to buying over the finished trades. */
    coinsReceived: number;
    coinsSpent: number;
    /**
     * The trades under way, by their baseline. An abort can land after packets did, so a resumed step
     * counts what moved since then and trades only the rest, and settles the coins against the same start.
     *
     * The baseline is the inventory count, so it is approximate when a guard's eat consumes the very item
     * being traded between the abort and the resume: a sale looks that much further along and
     * under-delivers by the eaten amount; a purchase of food looks that much less along and over-buys by
     * it (the inventory still ends at the requested count), and is price-checked again if the eat took
     * all of what it had bought. Neither exceeds the trade's amount.
     */
    inFlight: Baseline | null;
    /** Purchases that counted as made short of `count` (`minCount`), for the done reason. */
    short: string[];
    /** Purchases the empty shelf stopped short: the trades after them are made, then the run fails with these. */
    soldOut: SoldOut[];
    /** Every line found empty or above its price limit, though the purchase may count as made: for `diagnostics.soldOut`. */
    lacks: { trade: BuyTrade; held: number; each: number }[];
    /**
     * Why trades failed but for an empty shelf, by item, as soon as it is known: before the shop is closed, and also when it
     * shut under the others. However the run ends, it is told so (`verdict`), and no shelf is waited for (`diagnostics`).
     */
    failed: Map<string, Failed>;
    /** The run was ended for a purchase that timed out: for `diagnostics.timedOut`. */
    timedOut: boolean;
    /** Ticks waited for them so far. */
    waited: number;
    /** The wait is on: a guard may cut it, and the step ends in the middle of a long one. */
    waiting: boolean;
}
type Ctx = TaskContext<ShopParams, ShopMemory>;

/** The baseline of the trade at `index` that a cut-off run left in flight. */
const inFlightAt = (ctx: Ctx, index: number) =>
    ctx.memory.inFlight?.tradeIndex === index ? ctx.memory.inFlight : null;
type SellTrade = { kind: 'sell' } & ShopParams['sell'][number];
type BuyTrade = { kind: 'buy' } & ShopParams['buy'][number];
type Trade = SellTrade | BuyTrade;
/** The note on a purchase in the done reason that its price limit stopped short of `count`. */
const PRICE_NOTE = ' (price)';
/** The refusals that keep an Iron Man account its status, the gravest first: of a visit's failures they are the one told. */
const IRONMAN_CODES = ['status-at-risk', 'status-in-doubt', 'unstocked', 'overstocked'] as const;
type FailCode = 'pack-full' | (typeof IRONMAN_CODES)[number];
/** Refusals after which the least that arrived is not enough. */
const isUnsafe = (code?: FailCode) => code === 'status-at-risk' || code === 'status-in-doubt';
const failCode = (r: { ok: false; reason: string }): FailCode | undefined =>
    r.reason === 'no-inventory-space' ? 'pack-full' : IRONMAN_CODES.find(c => c === r.reason);
/**
 * How the trades in the shop ended, if they did not all go through: a failure that ends the run, a
 * trade cut off unfinished that the step's next run resumes, or (`yield`) a long price-limited buy
 * handing its rest to the next run before the step's budget runs short.
 */
type Ending = { kind: 'fail'; fail: string } | { kind: 'cut-off'; what: string; message: string } | { kind: 'yield' };

interface Failure {
    fail: string;
    code?: FailCode;
    /** The shelf asks too much, as it does with few left. */
    dear?: boolean;
    /** Nothing more of it came, though the shelf had shown some: as where another player took the last ones first. */
    timedOut?: boolean;
}
/** Why `trade` failed; `held` of a purchase is what the inventory held of it before. */
type Failed = Failure & { trade: Trade; held?: number };

const refusedUnsafe = (ctx: Ctx, t: Trade) => isUnsafe(ctx.memory.failed.get(t.item)?.code);

/** Ends the run for `f` once the shop is closed; the trade is no longer in flight, nor any other. */
function fail(ctx: Ctx, trade: Trade, held: number | undefined, f: Failure): Ending {
    // one that keeps the account its status stands until the whole count is there, whatever stops a later try
    if (isUnsafe(f.code) || !refusedUnsafe(ctx, trade)) ctx.memory.failed.set(trade.item, { ...f, trade, held });
    return { kind: 'fail', fail: f.fail };
}

/**
 * The failures that stand: not one of a purchase that has what it was for by now, in whichever visit and behind whatever cut
 * it arrived.
 */
const failures = (ctx: Ctx): Failed[] =>
    [...ctx.memory.failed.values()].filter(({ trade: t, held, code }) => {
        if (t.kind === 'sell' || held === undefined) return true;
        const need = isUnsafe(code) ? t.count : (t.minCount ?? t.count);
        return countItems(ctx.state(), exactName(t.item)) - held < need;
    });

/** What the visit failed for: of several the refusal that keeps the account its status, else the first. It ends the run. */
function verdict(ctx: Ctx): { fail: string; code?: FailCode } | null {
    const failed = failures(ctx);
    const worst = IRONMAN_CODES.map(c => failed.find(f => f.code === c)).find(f => f) ?? failed[0];
    if (!worst) return null;
    ctx.memory.timedOut = !!worst.timedOut;
    // Only with nothing traded: the runner repeats a run that ends so, and would trade the rest twice.
    const untouched = ctx.memory.coinsSpent === 0 && ctx.memory.coinsReceived === 0;
    const told = worst.code && (worst.code !== 'pack-full' || untouched);
    return { fail: worst.fail, ...(told && { code: worst.code }) };
}

/** Sells first, then buys, so a run funds its own purchases. */
const tradesOf = (params: ShopParams): Trade[] => [
    ...params.sell.map(t => ({ kind: 'sell' as const, ...t })),
    ...params.buy.map(t => ({ kind: 'buy' as const, ...t })),
];

/** The next trade to make, or undefined when all are made. */
const nextTrade = (ctx: Ctx): Trade | undefined => tradesOf(ctx.params)[ctx.memory.tradesMade];

/** The reason the shop's current (opening) price rules the trade out, or null. */
function priceRefusal(state: BotWorldState, t: Trade): string | null {
    const pattern = exactName(t.item);
    if (t.kind === 'sell') {
        if (t.minUnitPrice === undefined) return null;
        const quoted = state.shop.playerItems.find(i => pattern.test(i.name));
        if (!quoted) return `shop does not quote ${t.item}, cannot check minUnitPrice ${t.minUnitPrice}`;
        if (quoted.sellPrice < t.minUnitPrice)
            return `shop pays ${quoted.sellPrice} gp each for ${t.item}, below minUnitPrice ${t.minUnitPrice}`;
        return null;
    }
    if (t.maxUnitPrice === undefined) return null;
    const quoted = state.shop.shopItems.find(i => pattern.test(i.name));
    if (!quoted) return `shop does not stock ${t.item}, cannot check maxUnitPrice ${t.maxUnitPrice}`;
    if (quoted.buyPrice > t.maxUnitPrice)
        return `shop asks ${quoted.buyPrice} gp each for ${t.item}, above maxUnitPrice ${t.maxUnitPrice}`;
    return null;
}

/** Adds what the trade made or cost since its baseline to the run's coin totals. */
function settle(ctx: Ctx, t: Trade, start: Baseline): void {
    const coins = countItems(ctx.state(), COINS);
    if (t.kind === 'sell') ctx.memory.coinsReceived += Math.max(0, coins - start.coins);
    else ctx.memory.coinsSpent += Math.max(0, start.coins - coins);
}

/** The step's next run reopens the shop and resumes the trade; its coins are settled once it ends for good. */
const cutOff = (t: Trade, message: string): Ending => ({ kind: 'cut-off', what: `${t.kind} ${t.item}`, message });

/** Sells what of `t` has not left the inventory since `start`; `resumed` says an earlier run began it. */
function* performSell(ctx: Ctx, t: SellTrade, start: Baseline, resumed: boolean): Op<Ending | null> {
    const pattern = exactName(t.item);
    const held0 = start.held[0]!;
    const sold = Math.max(0, held0 - countItems(ctx.state(), pattern));
    // A resumed sale of all is done once none is left, a counted one once its count has left.
    if (resumed && (t.count === undefined ? countItems(ctx.state(), pattern) === 0 : sold >= t.count)) {
        yield* log(`sell ${t.item}: ${sold} already sold before the step was cut off`);
        settle(ctx, t, start);
        return null;
    }
    const r = yield* sell(ctx, pattern, t.count === undefined ? 'all' : t.count - sold);
    const held = countItems(ctx.state(), pattern);
    yield* log(`sold ${t.item}: ${r.message}; coins +${countItems(ctx.state(), COINS) - start.coins}`);
    if (!r.ok && r.reason === 'shop-not-open') return cutOff(t, `${r.reason}: ${r.message}`);
    // The op counts from the shop's list of the inventory; the trade is made only once the inventory
    // agrees, else the step's next run sells what is still held.
    if (r.ok && (t.count === undefined ? held > 0 : held0 - held < t.count))
        return cutOff(t, `shop reported "${r.message}" but the inventory still holds ${held} ${t.item}`);
    settle(ctx, t, start);
    if (r.ok) return null;
    return fail(ctx, t, undefined, {
        fail: `sell ${t.item} failed (${r.reason}): ${r.message}; coins received so far ${ctx.memory.coinsReceived}`,
    });
}

/**
 * Notes that the shelf has too little of `t`, or asks too much: one of it comes back in `each` ticks. `s` is a state with
 * the shop still open: the visit's last purchases close it behind them. False for a line that does not come back.
 */
function noteLack(ctx: Ctx, s: BotWorldState, t: BuyTrade, held: number): boolean {
    const line = lineOf(s, t.item);
    const each = line && refillTicks(s.shop, line, 1);
    if (each) ctx.memory.lacks.push({ trade: t, held, each });
    return !!each;
}

/**
 * Whether a purchase came up short as the shelf has none left, whatever else is on sale beside it: `timeout` too, where
 * another player took the last ones first. The shelf as it is shown tells it: where the shop closed behind the purchase
 * nothing does, and it is a plain failure, which the plan tries again.
 */
function shelfEmpty(s: BotWorldState, t: BuyTrade, { reason }: Extract<BuyResult, { ok: false }>): boolean {
    if (reason === 'out-of-stock') return true;
    const line = s.shop.isOpen ? s.shop.shopItems.find(i => exactName(t.item).test(i.name)) : undefined;
    return (reason === 'partial-fill' || reason === 'timeout') && line?.count === 0;
}

/**
 * A purchase that stopped short of `t.count`: made if `minCount` arrived (noted for the done reason,
 * with `note`), else the run fails with `failure`; where it is sold out, once the trades after it are made and it did
 * not come back in time.
 */
function* shortBuy(
    ctx: Ctx,
    t: BuyTrade,
    held: number,
    got: number,
    why: string,
    note: string,
    failure: string,
    /** What the purchase came to; absent for one stopped at its price. */
    r?: Extract<BuyResult, { ok: false }>,
    /** The shelf has none left: a state with the shop open. */
    soldOut?: BotWorldState | false,
    dear = false,
): Op<Ending | null> {
    const code = r && failCode(r);
    const timedOut = r?.reason === 'timeout';
    // no short shelf: the run has to say so
    if (soldOut) noteLack(ctx, soldOut, t, held);
    if (!isUnsafe(code) && !refusedUnsafe(ctx, t) && t.minCount !== undefined && got >= t.minCount) {
        yield* log(`buy ${t.item}: ${got} of ${t.count} arrived, enough (minCount ${t.minCount}): ${why}`);
        ctx.memory.short.push(`${t.item} ${got} of ${t.count}${note}`);
        return null;
    }
    if (soldOut) {
        yield* log(failure);
        ctx.memory.soldOut.push({ trade: t, held, failure, timedOut });
        return null;
    }
    return fail(ctx, t, held, { fail: failure, ...(code && { code }), ...(dear && { dear }), timedOut });
}

/**
 * Buys what of `t` has not arrived in the inventory since `start`. A price-limited buy (`minCount` and
 * `maxUnitPrice`) goes in lots (PRICE_CHUNK), stopping before the next one once the price is over the
 * limit; any other is one `buy` op.
 *
 * The client's quote (`buyPrice`) is worked out at the shop's default stock, so it does not rise as the
 * shelf empties: what the last lot really cost, from the coins and the count the inventory shows, is
 * the price that does.
 */
function* performBuy(ctx: Ctx, t: BuyTrade, start: Baseline, stepStart: number): Op<Ending | null> {
    const pattern = exactName(t.item);
    const arrived = () => Math.max(0, countItems(ctx.state(), pattern) - start.held[0]!);
    if (arrived() >= t.count) {
        yield* log(`buy ${t.item}: ${arrived()} already bought before the step was cut off`);
        settle(ctx, t, start);
        return null;
    }
    const limit = t.minCount === undefined ? undefined : t.maxUnitPrice;
    /** What a unit of this run's last lot cost. */
    let paid: number | undefined;
    for (let got = arrived(); got < t.count; got = arrived()) {
        let amount = t.count - got;
        if (limit !== undefined) {
            // The last lot can land in the snapshot the shop closed in; a shut shop lists no stock to check.
            if (!ctx.state().shop.isOpen) return cutOff(t, `shop closed after ${got} of ${t.count} arrived`);
            const over =
                priceRefusal(ctx.state(), t) ??
                (paid !== undefined && paid > limit
                    ? `the last lot cost ${Number(paid.toFixed(1))} gp each, above maxUnitPrice ${limit}`
                    : null);
            if (over) {
                settle(ctx, t, start);
                const dear = noteLack(ctx, ctx.state(), t, start.held[0]!);
                const left = countItems(ctx.state(), COINS);
                return yield* shortBuy(
                    ctx,
                    t,
                    start.held[0]!,
                    got,
                    over,
                    PRICE_NOTE,
                    `buy ${t.item} x${t.count} stopped at its price limit (got ${got}): ${over}; ${left} coins left`,
                    undefined,
                    false,
                    dear,
                );
            }
            amount = Math.min(amount, paid === undefined ? 1 : PRICE_CHUNK);
        }
        const before = countItems(ctx.state(), COINS);
        const r = yield* buy(ctx, pattern, amount);
        const coins = countItems(ctx.state(), COINS);
        yield* log(`bought ${t.item}: ${r.message}; coins ${before} -> ${coins}`);
        if (!r.ok && r.reason === 'shop-not-open') return cutOff(t, `${r.reason}: ${r.message}`);
        if (!r.ok) {
            settle(ctx, t, start);
            // `got` in the reason is the whole trade's, not only the last lot's.
            const total = limit === undefined ? r.amountBought : arrived();
            return yield* shortBuy(
                ctx,
                t,
                start.held[0]!,
                arrived(),
                r.message,
                '',
                `buy ${t.item} x${t.count} failed (${r.reason}, got ${total}): ${r.message}; ${coins} coins left`,
                r,
                shelfEmpty(ctx.state(), t, r) && ctx.state(),
            );
        }
        if (limit === undefined) break;
        paid = (before - coins) / r.amountBought;
        // Not after a lot over the limit: the next run would not know it and would buy one more.
        const goesOn = arrived() < t.count && paid <= limit;
        if (goesOn && ctx.state().tick - stepStart >= TRADE_STEP_YIELD_TICKS) {
            yield* log(`buy ${t.item}: ${arrived()} of ${t.count} so far; the step runs again for the rest`);
            return { kind: 'yield' };
        }
    }
    settle(ctx, t, start);
    return null;
}

/** A purchase that goes in one `buy` of its whole count: not one stopped at a price (PRICE_CHUNK lots). */
const unlimited = (t: Trade): t is BuyTrade =>
    t.kind === 'buy' && (t.minCount === undefined || t.maxUnitPrice === undefined);

/** How much over the opening quote a purchase is taken to cost at most: prices rise as the shelf empties. */
const PRICE_MARGIN = 1.5;

/**
 * The purchases from the next trade on that can be sent together: all of them unlimited, each of another item and
 * within its price, up to and including the first that may come up short (stock, coins or room), so that nothing is
 * bought past a trade that fails. The coins are only an estimate (below base stock the shop raises the price with
 * each unit, so a large buy can cost over PRICE_MARGIN times the quote): where it is wrong, a later listed buy sent
 * with the short one still goes through on the coins left, then the run fails.
 */
function purchasesTogether(ctx: Ctx): BuyTrade[] {
    const state = ctx.state();
    const out: BuyTrade[] = [];
    const names = new Set<string>();
    let coins = countItems(state, COINS);
    let free = INVENTORY_SLOTS - state.inventory.length;
    for (const t of tradesOf(ctx.params).slice(ctx.memory.tradesMade)) {
        if (!unlimited(t) || names.has(t.item.toLowerCase()) || priceRefusal(state, t)) break;
        names.add(t.item.toLowerCase());
        const line = state.shop.shopItems.find(i => exactName(t.item).test(i.name));
        out.push(t);
        if (!line || line.count < t.count) break;
        const slots = stacks(line.id) ? 1 : t.count;
        coins -= Math.ceil(line.buyPrice * t.count * PRICE_MARGIN);
        free -= slots;
        if (coins < 0 || free < 0) break;
    }
    return out;
}

/**
 * Buys several items together (buyAll), the shop closed behind them when they are the last trades. On a resume
 * `trades` are the ones the cut-off run sent, each counted from its baseline.
 */
function* performPurchases(ctx: Ctx, trades: BuyTrade[]): Op<Ending | null> {
    const index = ctx.memory.tradesMade;
    const state = ctx.state();
    const resumed = inFlightAt(ctx, index);
    const held = trades.map((t, n) => resumed?.held[n] ?? countItems(state, exactName(t.item)));
    const start: Baseline = { tradeIndex: index, coins: resumed?.coins ?? countItems(state, COINS), held };
    ctx.memory.inFlight = start;
    const arrived = (n: number) => Math.max(0, countItems(ctx.state(), exactName(trades[n]!.item)) - held[n]!);
    // A resumed purchase of which nothing arrived is checked at what the shop asks now, as performTrade does; one
    // over its price ends the trades before it is ordered.
    const refusals = trades.map((t, n) => (resumed && arrived(n) === 0 ? priceRefusal(state, t) : null));
    const over = refusals.findIndex(r => r !== null);
    const ordered = over < 0 ? trades : trades.slice(0, over);
    const wanted = ordered.map((t, n) => ({ n, target: exactName(t.item), amount: t.count - arrived(n) }));
    const orders = wanted.filter(o => o.amount > 0);
    const last = over < 0 && index + trades.length === tradesOf(ctx.params).length;
    const before = countItems(state, COINS);
    const results = yield* buyAll(
        ctx,
        orders,
        last ? { close: { target: exactName(ctx.params.npc), trade: tradeOption(ctx) } } : {},
    );
    const coins = countItems(ctx.state(), COINS);
    const resultOf = (n: number) => results[orders.findIndex(o => o.n === n)];
    const cut = ordered.flatMap((t, n) => {
        const r = resultOf(n);
        return r && !r.ok && r.reason === 'shop-not-open' ? [cutOff(t, `${r.reason}: ${r.message}`)] : [];
    })[0];
    if (cut) {
        // All of them are resumed, so no lack is noted yet: the next run would note it a second time. A refusal is, as its
        // shelf may be empty by then.
        for (const [n, t] of ordered.entries()) {
            const r = resultOf(n);
            const code = r && !r.ok && IRONMAN_CODES.find(c => c === r.reason);
            if (code) fail(ctx, t, held[n]!, { fail: `buy ${t.item} x${t.count} failed: ${r.message}`, code });
        }
        return cut;
    }
    let failed: Ending | null = null;
    // Each is looked at, also behind one that ends the run: what else is sold out has to be told.
    for (const [n, t] of ordered.entries()) {
        const r = resultOf(n);
        if (!r) {
            yield* log(`buy ${t.item}: ${arrived(n)} already bought before the step was cut off`);
        } else {
            yield* log(`bought ${t.item}: ${r.message}; coins ${before} -> ${coins}`);
            if (!r.ok) {
                const short = yield* shortBuy(
                    ctx,
                    t,
                    held[n]!,
                    arrived(n),
                    r.message,
                    '',
                    `buy ${t.item} x${t.count} failed (${r.reason}, got ${r.amountBought}): ${r.message}; ${coins} coins left`,
                    r,
                    shelfEmpty(ctx.state(), t, r) && state,
                );
                failed ??= short;
            }
        }
    }
    ctx.memory.coinsSpent += Math.max(0, start.coins - coins);
    if (over >= 0) {
        const dear = noteLack(ctx, state, trades[over]!, held[over]!);
        failed = fail(ctx, trades[over]!, held[over]!, { fail: refusals[over]!, dear });
    }
    if (failed) return failed;
    ctx.memory.tradesMade += trades.length;
    ctx.memory.inFlight = null;
    CUT_OFFS.clear(ctx);
    return null;
}

/** Makes the next trade with the shop open; null when it went through. */
function* performTrade(ctx: Ctx, t: Trade, stepStart: number): Op<Ending | null> {
    const state = ctx.state();
    const index = ctx.memory.tradesMade;
    const resumed = inFlightAt(ctx, index);
    const held = countItems(state, exactName(t.item));
    const start = resumed ?? { tradeIndex: index, coins: countItems(state, COINS), held: [held] };
    // The price is checked while nothing of the trade has moved: on its first run, or on a resume cut off
    // before its first packet landed. Once packets landed, the shop's prices have moved with its stock.
    const moved = t.kind === 'sell' ? start.held[0]! - held : held - start.held[0]!;
    if (moved <= 0) {
        const refusal = priceRefusal(state, t);
        if (refusal) {
            const dear = t.kind === 'buy' && noteLack(ctx, state, t, start.held[0]!);
            return fail(ctx, t, start.held[0]!, { fail: refusal, dear });
        }
    }
    ctx.memory.inFlight = start;
    const ending =
        t.kind === 'sell'
            ? yield* performSell(ctx, t, start, resumed !== null)
            : yield* performBuy(ctx, t, start, stepStart);
    if (ending) return ending;
    ctx.memory.tradesMade++;
    ctx.memory.inFlight = null;
    CUT_OFFS.clear(ctx);
    return null;
}

/**
 * The trades still to make, in order, with the shop open; the first that does not go through ends them.
 * Once the step has run TRADE_STEP_YIELD_TICKS since `stepStart`, it returns after the trade in hand,
 * and the step's next run makes the rest.
 */
function* performRemaining(ctx: Ctx, stepStart: number): Op<Ending | null> {
    for (let t = nextTrade(ctx); t; t = nextTrade(ctx)) {
        const made = ctx.memory.tradesMade;
        const flight = inFlightAt(ctx, made);
        // Trades cut off are resumed as they were sent: worked out again from what is left of coins, room and stock
        // they could be fewer, and the baselines dropped with them would be bought a second time. One baseline is
        // performTrade's, which knows what to check on a resume.
        const together = flight
            ? (tradesOf(ctx.params).slice(made, made + flight.held.length) as BuyTrade[])
            : purchasesTogether(ctx);
        const batched =
            together.length > 1 || (!flight && together.length === 1 && made + 1 === tradesOf(ctx.params).length);
        const ending = batched ? yield* performPurchases(ctx, together) : yield* performTrade(ctx, t, stepStart);
        if (ending) return ending;
        if (nextTrade(ctx) && ctx.state().tick - stepStart >= TRADE_STEP_YIELD_TICKS) {
            yield* log(`${ctx.memory.tradesMade} trades made; the step runs again for the rest`);
            return null;
        }
    }
    const { memory } = ctx;
    // set anew each time: a guard that cut the last tick of the patience leaves it on
    memory.waiting = outstanding(ctx).length > 0 && memory.waited < ctx.params.patience;
    if (memory.waiting) memory.waiting = yield* awaitRestock(ctx, stepStart);
    return null;
}

const lineOf = (s: BotWorldState, item: string) =>
    s.shop.isOpen ? s.shop.shopItems.find(i => exactName(item).test(i.name)) : undefined;

/** What a sold-out purchase still wants to count as made. */
const stillShort = (ctx: Ctx, { trade: t, held }: SoldOut): number =>
    (t.minCount ?? t.count) - Math.max(0, countItems(ctx.state(), exactName(t.item)) - held);
/** The sold-out purchases still short: the last unit of one may have landed as a guard cut the wait. */
const outstanding = (ctx: Ctx) => ctx.memory.soldOut.filter(o => stillShort(ctx, o) > 0);

/** The server's refusals (shop.rs2 buy_item) that are the account's to cure, not the shelf's. */
const NO_WAIT_HELPS = /enough coins|enough inventory space/i;

/**
 * Waits at the open shop for the sold-out lines and buys each unit as it comes back: the shop shows its shelf as it is at
 * every tick. Ends once all have what they need, or when none can have it in what is left of the patience: by the shop's own
 * rate, and once some came, by the rate they came at, as others buy here too. What is still short stays in `soldOut`, and
 * the run fails with it. True once the step has run TRADE_STEP_YIELD_TICKS since `stepStart`: its next run waits on.
 */
function* awaitRestock(ctx: Ctx, stepStart: number): Op<boolean> {
    const { memory } = ctx;
    // the last purchases may have closed it behind them
    const open = yield* openShop(ctx, exactName(ctx.params.npc), tradeOption(ctx));
    if (!open.ok) return false;
    for (const o of memory.soldOut) o.wait ??= { short: stillShort(ctx, o), cameAt: memory.waited };
    const patienceOf = (o: SoldOut) => Math.min(ctx.params.patience, o.trade.patience ?? Infinity);
    const inTime = (o: SoldOut) => {
        const left = patienceOf(o) - memory.waited;
        if (left <= 0) return false;
        const line = lineOf(ctx.state(), o.trade.item);
        const short = stillShort(ctx, o);
        const ticks = line ? refillTicks(ctx.state().shop, line, Math.max(0, short - line.count)) : null;
        if (ticks === null || ticks - (memory.waited - o.wait!.cameAt) > left) return false;
        const came = o.wait!.short - short;
        return came <= 0 || (short * memory.waited) / came <= left;
    };
    while (ctx.state().shop.isOpen) {
        for (const o of memory.soldOut) {
            const line = lineOf(ctx.state(), o.trade.item);
            if (!line?.count || priceRefusal(ctx.state(), o.trade)) continue;
            o.wait!.cameAt = memory.waited;
            const { tick } = ctx.state();
            const cursor = messageCursor(ctx.state());
            const coins = countItems(ctx.state(), COINS);
            let r: BuyResult;
            try {
                r = yield* buy(ctx, exactName(o.trade.item), Math.min(line.count, stillShort(ctx, o)));
            } finally {
                // also when a guard cuts it
                memory.waited += Math.max(0, ctx.state().tick - tick);
                memory.coinsSpent += Math.max(0, coins - countItems(ctx.state(), COINS));
            }
            yield* log(`${o.trade.item} is back: ${r.message}`);
            if (r.ok) continue;
            // No coins, no room, or not safe to buy: no wait changes that. For any other reason another player was quicker.
            const code = failCode(r);
            const why = systemMessagesSince(ctx.state(), cursor).find(m => NO_WAIT_HELPS.test(m.text))?.text;
            if (code || why) {
                fail(ctx, o.trade, o.held, { fail: `buy ${o.trade.item}: ${why ?? r.message}`, ...(code && { code }) });
                return false;
            }
        }
        memory.soldOut = outstanding(ctx);
        if (memory.soldOut.length && !ctx.state().shop.isOpen) return yield* shutMidWait(ctx);
        const waitedFor = memory.soldOut.filter(inTime);
        if (!waitedFor.length) return false;
        const wanted = waitedFor.map(o => o.trade.item);
        // the first of them to be given up: what is left is worked out again then
        const until = Math.min(...waitedFor.map(patienceOf));
        if (ctx.state().tick - stepStart >= TRADE_STEP_YIELD_TICKS) return true;
        yield* log(`waiting up to ${until - memory.waited} ticks for ${wanted.join(', ')}`);
        const back = (s: BotWorldState) => !s.shop.isOpen || wanted.some(item => lineOf(s, item)?.count);
        // counted tick by tick: a guard may cut the wait, and the next run has only what is left of it
        while (memory.waited < until && ctx.state().tick - stepStart < TRADE_STEP_YIELD_TICKS) {
            memory.waited++;
            if ((yield* wait('a sold-out item to come back', back, 1)).kind === 'met') {
                break;
            }
        }
        if (!ctx.state().shop.isOpen) return yield* shutMidWait(ctx);
    }
    return false;
}

/**
 * The shop was shut under the bot, as every hit of an NPC does. Auto-retaliate has the attacker first. True when the rest of
 * the patience can be waited on: the step's next run opens the shop again.
 */
function* shutMidWait(ctx: Ctx): Op<boolean> {
    const { tick } = ctx.state();
    let quiet;
    try {
        quiet = yield* wait('the attacker to be gone', s => !isAttacked(s), SHUT_WAIT_TICKS);
    } finally {
        // never for nothing, so that a shop that will not stay open uses the patience up; also when a guard cuts it
        ctx.memory.waited += Math.max(1, ctx.state().tick - tick);
    }
    return quiet.kind === 'met' && ctx.memory.waited < ctx.params.patience;
}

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
    const r = yield* walkTo(ctx, keeper.x, keeper.z, KEEPER_WALK_TOLERANCE);
    yield* log(`walk to ${keeper.name} (${keeper.x},${keeper.z}) to open the shop: ${r.message}`);
}

function soldOutEnd(ctx: Ctx): { fail: string; code?: FailCode | 'sold-out' } {
    const other = verdict(ctx);
    if (other) return other;
    const left = outstanding(ctx);
    ctx.memory.timedOut = left.some(o => o.timedOut);
    return { fail: left.map(o => o.failure).join('; '), code: 'sold-out' };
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
    memory: (): ShopMemory => ({
        tradesMade: 0,
        coinsReceived: 0,
        coinsSpent: 0,
        inFlight: null,
        short: [],
        soldOut: [],
        lacks: [],
        failed: new Map(),
        timedOut: false,
        waited: 0,
        waiting: false,
    }),
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,
    diagnostics(ctx) {
        const lacks = ctx.memory.lacks.flatMap(({ trade: t, held, each }): ShelfLack[] => {
            const got = Math.max(0, countItems(ctx.state(), exactName(t.item)) - held);
            // all that was asked for, which a wait is sized by: one for the minimum alone brings that at best
            const short = t.count - got;
            return short > 0
                ? [
                      {
                          shop: ctx.params.npc.replace(/[\^$]/g, ''),
                          item: t.item,
                          short,
                          each,
                          ...(got >= (t.minCount ?? t.count) && { optional: true as const }),
                      },
                  ]
                : [];
        });
        const failed = failures(ctx);
        const ended: PurchaseEnd = failed.every(f => f.dear) ? 'dear' : 'other';
        return {
            diagnostics: {
                ...(lacks.length && { soldOut: lacks, ...(failed.length && { ended }) }),
                ...(ctx.memory.timedOut && { timedOut: true }),
            },
        };
    },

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
