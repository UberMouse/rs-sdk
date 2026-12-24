// What buying and selling share: naming an item of the shop, and how long a packet may take.
import { SHOP_ACTION_DEADLINE_MS, shortestNameMatch } from '../../../sdk/action-quantity';
import type { InventoryItem, ShopItem } from '../../../sdk/types';
import { TICK_MS } from '../../lib/util';

/** buyFromShop's and a counted sellToShop's 5s wait for each packet to take effect, in ticks. */
export const SHOP_PACKET_WAIT_TICKS = Math.ceil(5000 / TICK_MS);

/** The 60 s deadline of a multi-packet buy or sell, in ticks. */
export const SHOP_DEADLINE_TICKS = Math.ceil(SHOP_ACTION_DEADLINE_MS / TICK_MS);

export type TradeFailure =
    | 'invalid-amount'
    | 'shop-not-open'
    | 'item-not-found'
    | 'partial-fill'
    | 'send-failed'
    | 'timeout';

/** A trade target as a message names it: an item by name, a pattern or name as written. */
export const targetLabel = (target: RegExp | string | { name: string }) =>
    typeof target === 'string' || target instanceof RegExp ? String(target) : target.name;

/** What buy and sell answer when no shop is open: nothing is sent. */
export const SHOP_NOT_OPEN = { reason: 'shop-not-open', message: 'Shop is not open' } as const;

/** The item of `items` (shop stock or the inventory as the shop lists it) that `target` names. */
export const resolveShopItem = (target: ShopItem | InventoryItem | string | RegExp, items: readonly ShopItem[]) =>
    typeof target === 'object' && !(target instanceof RegExp)
        ? (items.find(i => i.id === target.id) ?? null)
        : shortestNameMatch(items, target);

/** One line of a purchase: a shop item (or the shortest-named match of a name or pattern) and how many. */
export interface Order {
    target: ShopItem | string | RegExp;
    amount: number;
}
