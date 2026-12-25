// The wait at an open shop for a shelf that was found empty to fill again.
import type { BotWorldState } from '../../../sdk/types';
import { messageCursor, systemMessagesSince } from '../../actions/messages';
import { buy, type BuyResult, openShop } from '../../actions/shop';
import { log, type Op, wait } from '../../core/op';
import { isAttacked } from '../../lib/interrupts';
import { refillTicks } from '../../lib/shop-stock';
import { countItems, exactName } from '../../lib/util';
import { TRADE_STEP_YIELD_TICKS } from './limits';
import { affordable, COINS, failCode, lineOf, priceRefusal, targetOf } from './trades';
import { type Ctx, noteFailed, outstanding, type SoldOut, stillShort, tradeOption } from './visit';

/** An attacker who shut the shop during the wait gets this long to be beaten or to lose interest; then the run fails as sold out. */
const SHUT_WAIT_TICKS = 60;
/** The server's refusals (shop.rs2 buy_item) that are the account's to cure, not the shelf's. */
const NO_WAIT_HELPS = /enough coins|enough inventory space/i;

const patienceOf = (ctx: Ctx, o: SoldOut) => Math.min(ctx.params.patience, o.trade.patience ?? Infinity);
/**
 * Whether what is short of it can come in what is left of the patience: by the shop's own rate, and once some came, by
 * the rate they came at, as others buy here too.
 */
function inTime(ctx: Ctx, o: SoldOut): boolean {
    const { waited } = ctx.memory;
    const left = patienceOf(ctx, o) - waited;
    if (left <= 0) return false;
    const line = lineOf(ctx.state(), o.trade);
    const short = stillShort(ctx, o);
    const ticks = line ? refillTicks(ctx.state().shop, line, Math.max(0, short - line.count)) : null;
    if (ticks === null || ticks - (waited - o.wait!.cameAt) > left) return false;
    const came = o.wait!.short - short;
    return came <= 0 || (short * waited) / came <= left;
}

/**
 * Waits at the open shop for the sold-out lines and buys each unit as it comes back: the shop shows its shelf as it is at
 * every tick. Ends once all have what they need, or when none can have it in time (`inTime`). What is still short stays in
 * `soldOut`, and the run fails with it. True once the step has run TRADE_STEP_YIELD_TICKS since `stepStart`: its next run waits on.
 */
export function* awaitRestock(ctx: Ctx, stepStart: number): Op<boolean> {
    const { memory } = ctx;
    // the last purchases may have closed it behind them
    const open = yield* openShop(ctx, exactName(ctx.params.npc), tradeOption(ctx));
    if (!open.ok) return false;
    for (const o of memory.soldOut) o.wait ??= { short: stillShort(ctx, o), cameAt: memory.waited };
    while (ctx.state().shop.isOpen) {
        for (const o of memory.soldOut) {
            const line = lineOf(ctx.state(), o.trade);
            if (!line?.count || priceRefusal(ctx.state(), o.trade)) continue;
            const want = Math.min(line.count, stillShort(ctx, o));
            const { keepCoins = 0 } = ctx.params;
            const amount = keepCoins > 0 ? affordable(ctx.state(), o.trade, want, keepCoins) : want;
            if (amount === 0) {
                noteFailed(ctx, o.trade, o.held, {
                    fail: `buy ${o.trade.item}: ${keepCoins} coins are to stay, ${countItems(ctx.state(), COINS)} are left`,
                });
                return false;
            }
            o.wait!.cameAt = memory.waited;
            const { tick } = ctx.state();
            const cursor = messageCursor(ctx.state());
            const coins = countItems(ctx.state(), COINS);
            let r: BuyResult;
            try {
                r = yield* buy(ctx, targetOf(ctx.state(), o.trade), amount);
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
                noteFailed(ctx, o.trade, o.held, {
                    fail: `buy ${o.trade.item}: ${why ?? r.message}`,
                    ...(code && { code }),
                });
                return false;
            }
        }
        memory.soldOut = outstanding(ctx);
        if (memory.soldOut.length && !ctx.state().shop.isOpen) return yield* shutMidWait(ctx);
        const waitedFor = memory.soldOut.filter(o => inTime(ctx, o));
        if (!waitedFor.length) return false;
        const wanted = waitedFor.map(o => o.trade);
        // the first of them to be given up: what is left is worked out again then
        const until = Math.min(...waitedFor.map(o => patienceOf(ctx, o)));
        if (ctx.state().tick - stepStart >= TRADE_STEP_YIELD_TICKS) return true;
        yield* log(`waiting up to ${until - memory.waited} ticks for ${wanted.map(t => t.item).join(', ')}`);
        const back = (s: BotWorldState) => !s.shop.isOpen || wanted.some(t => lineOf(s, t)?.count);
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
