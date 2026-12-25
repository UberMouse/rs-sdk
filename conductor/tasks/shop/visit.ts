// What a visit has come to so far: the trades made, the ones under way, and which failed and why. It is the task's
// memory, so a step cut off by a guard resumes from it, and what the run says at its end is read off it.
import type { BotWorldState } from '../../../sdk/types';
import type { PurchaseEnd, ShelfLack } from '../../lib/restock';
import { refillTicks } from '../../lib/shop-stock';
import { matcher } from '../../lib/spot';
import type { TaskContext } from '../../lib/task';
import { countItems } from '../../lib/util';
import type { ShopParams } from './params';
import {
    type BuyTrade,
    COINS,
    type FailCode,
    heldOf,
    IRONMAN_CODES,
    isUnsafe,
    lineOf,
    type Trade,
    tradesOf,
    wareKey,
} from './trades';

/**
 * The baseline of the trades under way: the first one's index, the coins the inventory held before their first
 * send, and each one's item count then, in trade order (one trade, or the purchases sent together).
 */
export type Baseline = { tradeIndex: number; coins: number; held: number[] };
export interface SoldOut {
    trade: BuyTrade;
    /** What the inventory held of it before the purchase. */
    held: number;
    failure: string;
    /** As Failure.timedOut. */
    timedOut: boolean;
    /** What it was short of as the wait began, and the ticks waited as a unit last came back. */
    wait?: { short: number; cameAt: number };
}
export interface ShopMemory {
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
export type Ctx = TaskContext<ShopParams, ShopMemory>;

export const newVisit = (): ShopMemory => ({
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
});

export const tradeOption = (ctx: Ctx) => (ctx.params.trade === undefined ? undefined : matcher(ctx.params.trade));
/** The next trade to make, or undefined when all are made. */
export const nextTrade = (ctx: Ctx): Trade | undefined => tradesOf(ctx.params)[ctx.memory.tradesMade];
/** The baseline of the trade at `index` that a cut-off run left in flight. */
export const inFlightAt = (ctx: Ctx, index: number) =>
    ctx.memory.inFlight?.tradeIndex === index ? ctx.memory.inFlight : null;

export interface Failure {
    fail: string;
    code?: FailCode;
    /** The shelf asks too much, as it does with few left. */
    dear?: boolean;
    /** Nothing more of it came, though the shelf had shown some: as where another player took the last ones first. */
    timedOut?: boolean;
}
/** Why `trade` failed; `held` of a purchase is what the inventory held of it before. */
type Failed = Failure & { trade: Trade; held?: number };

const keyOf = (t: Trade) => (t.kind === 'buy' ? wareKey(t) : t.item);
export const refusedUnsafe = (ctx: Ctx, t: Trade) => isUnsafe(ctx.memory.failed.get(keyOf(t))?.code);

/** Notes that `trade` failed for `f`, which ends the run once the shop is closed. */
export function noteFailed(ctx: Ctx, trade: Trade, held: number | undefined, f: Failure): void {
    // one that keeps the account its status stands until the whole count is there, whatever stops a later try
    if (isUnsafe(f.code) || !refusedUnsafe(ctx, trade)) ctx.memory.failed.set(keyOf(trade), { ...f, trade, held });
}

/**
 * The failures that stand: not one of a purchase that has what it was for by now, in whichever visit and behind whatever cut
 * it arrived.
 */
export const failures = (ctx: Ctx): Failed[] =>
    [...ctx.memory.failed.values()].filter(({ trade: t, held, code }) => {
        if (t.kind === 'sell' || held === undefined) return true;
        const need = isUnsafe(code) ? t.count : (t.minCount ?? t.count);
        return heldOf(ctx.state(), t) - held < need;
    });

/** What the visit failed for: of several the refusal that keeps the account its status, else the first. It ends the run. */
export function verdict(ctx: Ctx): { fail: string; code?: FailCode } | null {
    const failed = failures(ctx);
    const worst = IRONMAN_CODES.map(c => failed.find(f => f.code === c)).find(f => f) ?? failed[0];
    if (!worst) return null;
    ctx.memory.timedOut = !!worst.timedOut;
    // Only with nothing traded: the runner repeats a run that ends so, and would trade the rest twice.
    const untouched = ctx.memory.coinsSpent === 0 && ctx.memory.coinsReceived === 0;
    const told = worst.code && (worst.code !== 'pack-full' || untouched);
    return { fail: worst.fail, ...(told && { code: worst.code }) };
}

/** Adds what the trade made or cost since its baseline to the run's coin totals. */
export function settle(ctx: Ctx, t: Trade, start: Baseline): void {
    const coins = countItems(ctx.state(), COINS);
    if (t.kind === 'sell') ctx.memory.coinsReceived += Math.max(0, coins - start.coins);
    else ctx.memory.coinsSpent += Math.max(0, start.coins - coins);
}

/**
 * Notes that the shelf has too little of `t`, or asks too much: one of it comes back in `each` ticks. `s` is a state with
 * the shop still open: the visit's last purchases close it behind them. False for a line that does not come back.
 */
export function noteLack(ctx: Ctx, s: BotWorldState, t: BuyTrade, held: number): boolean {
    const line = lineOf(s, t);
    const each = line && refillTicks(s.shop, line, 1);
    if (each) ctx.memory.lacks.push({ trade: t, held, each });
    return !!each;
}

/** What a sold-out purchase still wants to count as made. */
export const stillShort = (ctx: Ctx, { trade: t, held }: SoldOut): number =>
    (t.minCount ?? t.count) - Math.max(0, heldOf(ctx.state(), t) - held);
/** The sold-out purchases still short: the last unit of one may have landed as a guard cut the wait. */
export const outstanding = (ctx: Ctx) => ctx.memory.soldOut.filter(o => stillShort(ctx, o) > 0);

/** Why a run that made its other trades still fails: a refusal that stands, else the shelves found empty. */
export function soldOutEnd(ctx: Ctx): { fail: string; code?: FailCode | 'sold-out' } {
    const other = verdict(ctx);
    if (other) return other;
    const left = outstanding(ctx);
    ctx.memory.timedOut = left.some(o => o.timedOut);
    return { fail: left.map(o => o.failure).join('; '), code: 'sold-out' };
}

/** What a plan reads of a run that came short: the shelves with too little, and that a purchase timed out. */
export function shortfalls(ctx: Ctx) {
    const lacks = ctx.memory.lacks.flatMap(({ trade: t, held, each }): ShelfLack[] => {
        const got = Math.max(0, heldOf(ctx.state(), t) - held);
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
    const overstocked = failed.filter(f => f.code === 'overstocked').map(f => f.trade.item);
    const ended: PurchaseEnd = failed.every(f => f.dear) ? 'dear' : 'other';
    return {
        ...(lacks.length && { soldOut: lacks, ...(failed.length && { ended }) }),
        ...(overstocked.length && { overstocked }),
        ...(ctx.memory.timedOut && { timedOut: true }),
    };
}
