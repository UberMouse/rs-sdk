// The trades of a visit, made in order with the shop open.
import type { BotWorldState } from '../../../sdk/types';
import { buy, buyAll, type BuyResult, sell } from '../../actions/shop';
import { log, type Op } from '../../core/op';
import { countItems, exactName } from '../../lib/util';
import { awaitRestock } from './empty-shelf';
import { CUT_OFFS, TRADE_STEP_YIELD_TICKS } from './limits';
import { PRICE_CHUNK } from './params';
import {
    affordable,
    type BuyTrade,
    COINS,
    failCode,
    heldOf,
    IRONMAN_CODES,
    isUnsafe,
    priceRefusal,
    purchasesTogether,
    type SellTrade,
    shelfEmpty,
    targetOf,
    type Trade,
    tradesOf,
} from './trades';
import {
    type Baseline,
    type Ctx,
    type Failure,
    inFlightAt,
    nextTrade,
    noteFailed,
    noteLack,
    outstanding,
    refusedUnsafe,
    settle,
    tradeOption,
} from './visit';

/** The note on a purchase in the done reason that its price limit stopped short of `count`. */
export const PRICE_NOTE = ' (price)';

/**
 * How the trades in the shop ended, if they did not all go through: a failure that ends the run, a
 * trade cut off unfinished that the step's next run resumes, or (`yield`) a long price-limited buy
 * handing its rest to the next run before the step's budget runs short.
 */
export type Ending =
    | { kind: 'fail'; fail: string }
    | { kind: 'cut-off'; what: string; message: string }
    | { kind: 'yield' };

/** The failure of a trade: it ends the run once the shop is closed. */
function fail(ctx: Ctx, trade: Trade, held: number | undefined, f: Failure): Ending {
    noteFailed(ctx, trade, held, f);
    return { kind: 'fail', fail: f.fail };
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

interface ShortBuy {
    /** What the inventory held of it before the purchase, and what arrived. */
    held: number;
    got: number;
    why: string;
    /** What the run fails with when that is not enough. */
    failure: string;
    /** What the purchase came to; absent for one stopped at its price, which is `dear` where it can fall again. */
    r?: Extract<BuyResult, { ok: false }>;
    dear?: boolean;
    /** The shelf has none left: a state with the shop open. */
    soldOut?: BotWorldState | false;
}

/**
 * A purchase that stopped short of `t.count`: made if `minCount` arrived (noted for the done reason), else the run
 * fails with `failure`; where it is sold out, once the trades after it are made and it did not come back in time.
 */
function* shortBuy(ctx: Ctx, t: BuyTrade, { held, got, why, failure, r, dear, soldOut }: ShortBuy): Op<Ending | null> {
    const code = r && failCode(r);
    const timedOut = r?.reason === 'timeout';
    // no short shelf: the run has to say so
    if (soldOut) noteLack(ctx, soldOut, t, held);
    if (!isUnsafe(code) && !refusedUnsafe(ctx, t) && t.minCount !== undefined && got >= t.minCount) {
        yield* log(`buy ${t.item}: ${got} of ${t.count} arrived, enough (minCount ${t.minCount}): ${why}`);
        ctx.memory.short.push(`${t.item} ${got} of ${t.count}${r ? '' : PRICE_NOTE}`);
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
    const arrived = () => Math.max(0, heldOf(ctx.state(), t) - start.held[0]!);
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
                return yield* shortBuy(ctx, t, {
                    held: start.held[0]!,
                    got,
                    why: over,
                    failure: `buy ${t.item} x${t.count} stopped at its price limit (got ${got}): ${over}; ${left} coins left`,
                    dear,
                });
            }
            amount = Math.min(amount, paid === undefined ? 1 : PRICE_CHUNK);
        }
        const { keepCoins = 0 } = ctx.params;
        if (keepCoins > 0) {
            if (!ctx.state().shop.isOpen) return cutOff(t, `shop closed after ${got} of ${t.count} arrived`);
            const fits = affordable(ctx.state(), t, amount, keepCoins);
            if (fits === 0) {
                settle(ctx, t, start);
                const why = `${keepCoins} coins are to stay, ${countItems(ctx.state(), COINS)} are left`;
                return yield* shortBuy(ctx, t, {
                    held: start.held[0]!,
                    got,
                    why,
                    failure: `buy ${t.item} x${t.count} stopped at the coins that stay (got ${got}): ${why}`,
                });
            }
            amount = fits;
        }
        const before = countItems(ctx.state(), COINS);
        const r = yield* buy(ctx, targetOf(ctx.state(), t), amount);
        const coins = countItems(ctx.state(), COINS);
        yield* log(`bought ${t.item}: ${r.message}; coins ${before} -> ${coins}`);
        if (!r.ok && r.reason === 'shop-not-open') return cutOff(t, `${r.reason}: ${r.message}`);
        if (!r.ok) {
            settle(ctx, t, start);
            // `got` in the reason is the whole trade's, not only the last lot's.
            const total = limit === undefined ? r.amountBought : arrived();
            return yield* shortBuy(ctx, t, {
                held: start.held[0]!,
                got: arrived(),
                why: r.message,
                failure: `buy ${t.item} x${t.count} failed (${r.reason}, got ${total}): ${r.message}; ${coins} coins left`,
                r,
                soldOut: shelfEmpty(ctx.state(), t, r) && ctx.state(),
            });
        }
        // one cut to the coins that may go is looked at again
        if (limit === undefined && amount === t.count - got) break;
        if (limit === undefined) continue;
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

/**
 * Buys several items together (buyAll), the shop closed behind them when they are the last trades. On a resume
 * `trades` are the ones the cut-off run sent, each counted from its baseline.
 */
function* performPurchases(ctx: Ctx, trades: BuyTrade[]): Op<Ending | null> {
    const index = ctx.memory.tradesMade;
    const state = ctx.state();
    const resumed = inFlightAt(ctx, index);
    const held = trades.map((t, n) => resumed?.held[n] ?? heldOf(state, t));
    const start: Baseline = { tradeIndex: index, coins: resumed?.coins ?? countItems(state, COINS), held };
    ctx.memory.inFlight = start;
    const arrived = (n: number) => Math.max(0, heldOf(ctx.state(), trades[n]!) - held[n]!);
    // A resumed purchase of which nothing arrived is checked at what the shop asks now, as performTrade does; one
    // over its price ends the trades before it is ordered.
    const refusals = trades.map((t, n) => (resumed && arrived(n) === 0 ? priceRefusal(state, t) : null));
    const over = refusals.findIndex(r => r !== null);
    const ordered = over < 0 ? trades : trades.slice(0, over);
    const wanted = ordered.map((t, n) => ({ n, target: targetOf(state, t), amount: t.count - arrived(n) }));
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
            if (code) noteFailed(ctx, t, held[n]!, { fail: `buy ${t.item} x${t.count} failed: ${r.message}`, code });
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
                const short = yield* shortBuy(ctx, t, {
                    held: held[n]!,
                    got: arrived(n),
                    why: r.message,
                    failure: `buy ${t.item} x${t.count} failed (${r.reason}, got ${r.amountBought}): ${r.message}; ${coins} coins left`,
                    r,
                    soldOut: shelfEmpty(ctx.state(), t, r) && state,
                });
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
    const held = t.kind === 'buy' ? heldOf(state, t) : countItems(state, exactName(t.item));
    const start = resumed ?? { tradeIndex: index, coins: countItems(state, COINS), held: [held] };
    // The price of a purchase is checked while nothing of it has arrived: on its first run, or on a resume cut off
    // before its first packet landed. Once packets landed, the shop's prices have moved with its stock.
    const refusal = t.kind === 'buy' && held <= start.held[0]! ? priceRefusal(state, t) : null;
    if (refusal && t.kind === 'buy')
        return fail(ctx, t, start.held[0]!, { fail: refusal, dear: noteLack(ctx, state, t, start.held[0]!) });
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
export function* performRemaining(ctx: Ctx, stepStart: number): Op<Ending | null> {
    for (let t = nextTrade(ctx); t; t = nextTrade(ctx)) {
        const made = ctx.memory.tradesMade;
        const flight = inFlightAt(ctx, made);
        // Trades cut off are resumed as they were sent: worked out again from what is left of coins, room and stock
        // they could be fewer, and the baselines dropped with them would be bought a second time. One baseline is
        // performTrade's, which knows what to check on a resume.
        const together = flight
            ? (tradesOf(ctx.params).slice(made, made + flight.held.length) as BuyTrade[])
            : purchasesTogether(ctx.state(), tradesOf(ctx.params).slice(made), ctx.params.keepCoins);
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
