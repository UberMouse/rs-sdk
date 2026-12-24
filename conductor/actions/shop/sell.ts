// Selling to the open shop. `sell` 'all' is the counted sale with the amount the shop lists at the start (Sell-10/5/1).
import {
    classifyQuantity,
    MAX_SHOP_ACTION_PACKETS,
    MAX_SHOP_ACTION_QUANTITY,
    nextShopStep,
    validateActionQuantity,
} from '../../../sdk/action-quantity';
import type { BotWorldState, InventoryItem, ShopItem } from '../../../sdk/types';
import type { Op } from '../../core/op';
import { send, wait } from '../../core/op';
import { TICK_MS } from '../../lib/util';
import type { ActionContext, Failure } from '../context';
import { messageCursor, messageSince } from '../messages';
import {
    SHOP_PACKET_WAIT_TICKS,
    SHOP_DEADLINE_TICKS,
    type TradeFailure,
    targetLabel,
    SHOP_NOT_OPEN,
    resolveShopItem,
} from './order';

/** sellToShop('all')'s 3s wait for each packet to take effect, in ticks. */
export const SELL_ALL_PACKET_WAIT_TICKS = Math.ceil(3000 / TICK_MS);

const CANT_SELL = /can't sell this item/i;

type SellResult =
    | { ok: true; amountSold: number; message: string }
    | (Failure<TradeFailure | 'rejected'> & { amountSold: number });

/** How a "can't sell" game message reads for an item, in upstream's (sellToShop's) wording. */
function sellRejection(text: string, name: string): string {
    if (/to this shop/i.test(text)) return `Shop doesn't buy ${name}`;
    if (/to a shop/i.test(text)) return `Cannot sell ${name} to any shop`;
    return `${name} is not tradeable`;
}

const playerCount = (s: BotWorldState, id: number) =>
    s.shop.playerItems.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);

/**
 * Sells `amount` of an inventory item (an item, or the shortest-named match of a name or pattern) to
 * the open shop, or all of it, in Sell-10/5/1 packets, each waiting for the shop's count of it to fall.
 * The shop's slot for the item is looked up again before every packet: selling a batch of unstackable
 * items removes the slot the first one sat in. A "can't sell this item" answer is `rejected` (the shop
 * does not buy it, or nobody does). Success needs the full amount: a short fill is `partial-fill`, or
 * `timeout` when none left. A shop that closes mid-sale is `shop-not-open`: a closed shop publishes no
 * list of the inventory, so `amountSold` is what had left as of the last state the shop showed open,
 * and a packet in flight as it closed may have sold more (the inventory tells).
 */
export function* sell(
    ctx: ActionContext,
    target: ShopItem | InventoryItem | string | RegExp,
    amount: number | 'all' = 1,
): Op<SellResult> {
    const valid = amount === 'all' ? null : validateActionQuantity(amount, { max: MAX_SHOP_ACTION_QUANTITY });
    if (valid && !valid.valid) return { ok: false, reason: 'invalid-amount', amountSold: 0, message: valid.message };
    let s = ctx.state();
    if (!s.shop.isOpen) return { ok: false, ...SHOP_NOT_OPEN, amountSold: 0 };
    const item = resolveShopItem(target, s.shop.playerItems);
    if (!item) {
        return {
            ok: false,
            reason: 'item-not-found',
            amountSold: 0,
            message: `Item not found to sell: ${targetLabel(target)}`,
        };
    }
    const { id, name } = item;
    const cursor = messageCursor(s);
    const countBefore = playerCount(s, id);
    const requested = amount === 'all' ? countBefore : amount;
    const packetWait = amount === 'all' ? SELL_ALL_PACKET_WAIT_TICKS : SHOP_PACKET_WAIT_TICKS;
    const deadline = s.tick + SHOP_DEADLINE_TICKS;
    const rejection = (st: BotWorldState) => messageSince(st, cursor, CANT_SELL);

    /** As of the last state the shop showed open. */
    let sold = 0;
    type Stop = { reason: 'rejected' | 'shop-not-open' | 'send-failed' | 'timeout'; message: string };
    // What the sale came to; `stop` says why the loop ended short, if it did. A refusal or a closed shop
    // is reported as such whatever sold before it.
    const outcome = (stop: Stop): SellResult => {
        if (stop.reason === 'rejected' || stop.reason === 'shop-not-open')
            return { ok: false, ...stop, amountSold: sold };
        const quantity = classifyQuantity(requested, sold);
        if (quantity.complete) return { ok: true, amountSold: sold, message: `Sold ${name} x${sold}` };
        if (quantity.partial) {
            const short = `Sold ${name} x${sold} of ${requested} requested`;
            return { ok: false, reason: 'partial-fill', amountSold: sold, message: short };
        }
        return { ok: false, ...stop, amountSold: sold };
    };
    const timedOut: Stop = { reason: 'timeout', message: `Failed to sell ${name} (timeout)` };

    let packets = 0;
    while (sold < requested && packets < MAX_SHOP_ACTION_PACKETS && s.tick < deadline) {
        const current = s.shop.playerItems.find(i => i.id === id);
        if (!current) break;
        const before = playerCount(s, id);
        const step = nextShopStep(requested - sold);
        const sent = yield* send({ type: 'shopSell', slot: current.slot, amount: step, reason: `sell ${name}` });
        if (!sent.success) return outcome({ reason: 'send-failed', message: sent.message });
        packets++;
        const w = yield* wait(
            `sell ${name}`,
            st => !st.shop.isOpen || rejection(st) !== null || playerCount(st, id) < before,
            packetWait,
        );
        s = w.state;
        if (s.shop.isOpen) sold = Math.max(0, countBefore - playerCount(s, id));
        const refused = rejection(s);
        if (refused) {
            const why = sellRejection(refused, name);
            return outcome({
                reason: 'rejected',
                message: sold > 0 ? `${why} (sold x${sold} of ${requested} first)` : why,
            });
        }
        if (!s.shop.isOpen) {
            return outcome({
                reason: 'shop-not-open',
                message: `Shop closed with ${name} x${sold} of ${requested} sold`,
            });
        }
        if (w.kind === 'timeout') return outcome(timedOut);
    }
    return outcome(timedOut);
}
