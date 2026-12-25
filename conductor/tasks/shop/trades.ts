// What there is to trade and what the shelf allows: worked out from the params and one state, nothing sent.
import type { BotWorldState } from '../../../sdk/types';
import type { BuyResult } from '../../actions/shop';
import { stacks } from '../../lib/packs';
import { defaultStock, orderCost, shopPrices } from '../../lib/shop-stock';
import { countItems, exactName, INVENTORY_SLOTS } from '../../lib/util';
import type { ShopParams } from './params';

export const COINS = /^coins$/i;

export type SellTrade = { kind: 'sell' } & ShopParams['sell'][number];
export type BuyTrade = { kind: 'buy' } & ShopParams['buy'][number];
export type Trade = SellTrade | BuyTrade;

/** Sells first, then buys, so a run funds its own purchases. */
export const tradesOf = (params: ShopParams): Trade[] => [
    ...params.sell.map(t => ({ kind: 'sell' as const, ...t })),
    ...params.buy.map(t => ({ kind: 'buy' as const, ...t })),
];

/** What a purchase is for: its name, and one of its `ids` where it lists them. */
type Ware = Pick<BuyTrade, 'item' | 'ids'>;
const isWare = ({ item, ids }: Ware, i: { id: number; name: string }): boolean =>
    exactName(item).test(i.name) && (ids?.includes(i.id) ?? true);
/** How many of it the inventory holds. */
export const heldOf = (s: BotWorldState, t: Ware): number =>
    t.ids ? s.inventory.reduce((n, i) => n + (isWare(t, i) ? i.count : 0), 0) : countItems(s, exactName(t.item));
/** Two trades of one name with other ids are two wares. */
export const wareKey = ({ item, ids }: { item: string; ids?: number[] }): string =>
    ids ? `${item.toLowerCase()}#${ids.join()}` : item.toLowerCase();
/** Its line; of several ids that serve the first with stock. */
const shelved = (s: BotWorldState, t: Ware) => {
    const lines = s.shop.shopItems.filter(i => isWare(t, i));
    return (t.ids && lines.find(i => i.count > 0)) ?? lines[0];
};
export const lineOf = (s: BotWorldState, t: Ware) => (s.shop.isOpen ? shelved(s, t) : undefined);
/** What the buy op is sent for: the line itself for one with `ids`; where the shop has none of them, a name that finds nothing. */
export const targetOf = (s: BotWorldState, t: Ware) =>
    t.ids ? (shelved(s, t) ?? exactName(`${t.item} #${t.ids.join()}`)) : exactName(t.item);

/** The reason the shop's current (opening) price rules the purchase out, or null. */
export function priceRefusal(state: BotWorldState, t: BuyTrade): string | null {
    if (t.maxUnitPrice === undefined) return null;
    const quoted = shelved(state, t);
    if (!quoted) return `shop does not stock ${t.item}, cannot check maxUnitPrice ${t.maxUnitPrice}`;
    if (quoted.buyPrice > t.maxUnitPrice)
        return `shop asks ${quoted.buyPrice} gp each for ${t.item}, above maxUnitPrice ${t.maxUnitPrice}`;
    return null;
}

/** The refusals that keep an Iron Man account its status, the gravest first: of a visit's failures they are the one told. */
export const IRONMAN_CODES = ['status-at-risk', 'status-in-doubt', 'unstocked', 'overstocked'] as const;
export type FailCode = 'pack-full' | (typeof IRONMAN_CODES)[number];
/** Refusals after which the least that arrived is not enough. */
export const isUnsafe = (code?: FailCode) => code === 'status-at-risk' || code === 'status-in-doubt';
export const failCode = (r: { ok: false; reason: string }): FailCode | undefined =>
    r.reason === 'no-inventory-space' ? 'pack-full' : IRONMAN_CODES.find(c => c === r.reason);

/**
 * Whether a purchase came up short as the shelf has none left, whatever else is on sale beside it: `timeout` too, where
 * another player took the last ones first. The shelf as it is shown tells it: where the shop closed behind the purchase
 * nothing does, and it is a plain failure, which the plan tries again.
 */
export function shelfEmpty(s: BotWorldState, t: BuyTrade, { reason }: Extract<BuyResult, { ok: false }>): boolean {
    if (reason === 'out-of-stock') return true;
    return (reason === 'partial-fill' || reason === 'timeout') && lineOf(s, t)?.count === 0;
}

/** A purchase that goes in one `buy` of its whole count: not one stopped at a price (PRICE_CHUNK lots). */
const unlimited = (t: Trade): t is BuyTrade =>
    t.kind === 'buy' && (t.minCount === undefined || t.maxUnitPrice === undefined);

/** How much over the opening quote a purchase is taken to cost at most: prices rise as the shelf empties. */
const PRICE_MARGIN = 1.5;

/** What the open shop charges for `amount` of `t`, or for all it has: by the server's prices, else its quote and a margin. */
function orderPrice(s: BotWorldState, t: Ware, amount: number): number {
    const line = shelved(s, t);
    if (!line) return 0;
    const n = Math.min(amount, line.count);
    const [base, prices] = [defaultStock(s.shop)?.get(line.id), shopPrices(s.shop)];
    return base === undefined || !prices.length
        ? Math.ceil(line.buyPrice * n * PRICE_MARGIN)
        : Math.max(...prices.map(p => orderCost(line, base, n, p)));
}
/** The most of `amount` that the coins pay for with `keep` of them left. */
export function affordable(s: BotWorldState, t: Ware, amount: number, keep: number): number {
    const purse = countItems(s, COINS) - keep;
    let [low, high] = [0, amount];
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (orderPrice(s, t, mid) <= purse) low = mid;
        else high = mid - 1;
    }
    return low;
}

/**
 * The purchases at the head of `trades` that can be sent together: all of them unlimited, each of another item and
 * within its price, up to and including the first that may come up short (stock, coins or room), so that nothing is
 * bought past a trade that fails. The coins are only an estimate (below base stock the shop raises the price with
 * each unit, so a large buy can cost over PRICE_MARGIN times the quote): where it is wrong, a later listed buy sent
 * with the short one still goes through on the coins left, then the run fails. With coins to `keep` none goes in that
 * the rest does not pay for in full.
 */
export function purchasesTogether(state: BotWorldState, trades: readonly Trade[], keep = 0): BuyTrade[] {
    const out: BuyTrade[] = [];
    const names = new Set<string>();
    let coins = countItems(state, COINS);
    let free = INVENTORY_SLOTS - state.inventory.length;
    let stays = keep;
    for (const t of trades) {
        if (!unlimited(t) || names.has(wareKey(t)) || priceRefusal(state, t)) break;
        if (keep > 0) {
            if (affordable(state, t, t.count, stays) < t.count) break;
            stays += orderPrice(state, t, t.count);
        }
        names.add(wareKey(t));
        const line = shelved(state, t);
        out.push(t);
        if (!line || line.count < t.count) break;
        const slots = stacks(line.id) ? 1 : t.count;
        coins -= Math.ceil(line.buyPrice * t.count * PRICE_MARGIN);
        free -= slots;
        if (coins < 0 || free < 0) break;
    }
    return out;
}
