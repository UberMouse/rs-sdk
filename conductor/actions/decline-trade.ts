// Not ported: sdk/actions.ts `trade` closes its own screen; closest upstream is trade @ 4c2069cc0.
// Declines an open trade and sees the goods home. While a trade is open the server holds what the bot offered outside
// its pack (interface_trade/scripts/trade.rs2, movetotrade), and gives it back as it reads the close. The client shuts
// the screen at once, before the server has read a thing, so a shut screen says nothing of the pack: whoever counts
// it then is one short.
import type { BotWorldState, TradeState } from '../../sdk/types';
import { type Op, ticks } from '../core/op';
import type { ActionContext } from './context';
import { messageCursor, messageSince, systemOnly } from './messages';
import { closeModalUntil, type CloseModalResult } from './modal';

const NO_TRADE: TradeState = {
    isOpen: false,
    screen: null,
    partner: null,
    myOffer: [],
    theirOffer: [],
    myAccepted: false,
    partnerAccepted: false,
};
export const tradeOf = (s: BotWorldState): TradeState => s.trade ?? NO_TRADE;
export const tradeClosed = (s: BotWorldState): boolean => !tradeOf(s).isOpen;

const CLOSE_TICKS = 4;
/** Ticks for the goods to be back in the pack: a click shows after 1 to 3 on the public server. */
export const GOODS_BACK_TICKS = 12;
/** Ticks the pack must stay as it is when nothing shows whether the server has read the close: longer than a click takes. */
const QUIET_TICKS = 4;
/** What both sides are told when the trade was made after all, just before the close. */
const MADE = /^Accepted trade\.$/;

const heldById = (s: BotWorldState, id: number) => s.inventory.reduce((n, i) => (i.id === id ? n + i.count : n), 0);
const packOf = (s: BotWorldState) => s.inventory.map(i => `${i.slot}:${i.id}x${i.count}`).join();

/**
 * Closes the open trade, whichever of its screens shows, and waits until the pack is what the bot has: the goods it had
 * offered are back, or the trade was made in the same moment and they are gone. ok when no trade is open.
 */
export function* declineTrade(ctx: ActionContext): Op<CloseModalResult> {
    const open = ctx.state();
    if (tradeClosed(open)) return { ok: true, message: 'no trade open' };
    const cursor = messageCursor(open);
    const owed = new Map<number, number>();
    for (const i of tradeOf(open).myOffer) owed.set(i.id, (owed.get(i.id) ?? heldById(open, i.id)) + i.count);
    const closed = yield* closeModalUntil(ctx, 'trade', tradeClosed, CLOSE_TICKS);
    if (!closed.ok) return closed;

    const from = ctx.state().tick;
    let pack = packOf(ctx.state());
    let since = from;
    for (;;) {
        const s = ctx.state();
        if (packOf(s) !== pack) {
            pack = packOf(s);
            since = s.tick;
        }
        const quiet = s.tick - since;
        const answered =
            messageSince(systemOnly(s), cursor, MADE) !== null ||
            (owed.size > 0 && [...owed].every(([id, n]) => heldById(s, id) >= n));
        // The second screen can still open after the close was sent, until the server reads it.
        if (tradeClosed(s) && (answered ? quiet >= 1 : owed.size === 0 && quiet >= QUIET_TICKS))
            return { ok: true, message: 'trade declined, the pack is settled' };
        if (s.tick - from >= GOODS_BACK_TICKS)
            return {
                ok: false,
                reason: 'timeout',
                message: `the goods offered are not back in the pack ${GOODS_BACK_TICKS} ticks after the trade was closed`,
            };
        yield* ticks(1);
    }
}
