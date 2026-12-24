// What there is to trade and what the shelf allows: worked out from the params and one state, nothing sent.
import type { BotWorldState } from '../../../sdk/types';
import type { BuyResult } from '../../actions/shop';
import { stacks } from '../../lib/packs';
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

export const lineOf = (s: BotWorldState, item: string) =>
    s.shop.isOpen ? s.shop.shopItems.find(i => exactName(item).test(i.name)) : undefined;

/** The reason the shop's current (opening) price rules the purchase out, or null. */
export function priceRefusal(state: BotWorldState, t: BuyTrade): string | null {
    if (t.maxUnitPrice === undefined) return null;
    const quoted = state.shop.shopItems.find(i => exactName(t.item).test(i.name));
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
    return (reason === 'partial-fill' || reason === 'timeout') && lineOf(s, t.item)?.count === 0;
}

/** A purchase that goes in one `buy` of its whole count: not one stopped at a price (PRICE_CHUNK lots). */
const unlimited = (t: Trade): t is BuyTrade =>
    t.kind === 'buy' && (t.minCount === undefined || t.maxUnitPrice === undefined);

/** How much over the opening quote a purchase is taken to cost at most: prices rise as the shelf empties. */
const PRICE_MARGIN = 1.5;

/**
 * The purchases at the head of `trades` that can be sent together: all of them unlimited, each of another item and
 * within its price, up to and including the first that may come up short (stock, coins or room), so that nothing is
 * bought past a trade that fails. The coins are only an estimate (below base stock the shop raises the price with
 * each unit, so a large buy can cost over PRICE_MARGIN times the quote): where it is wrong, a later listed buy sent
 * with the short one still goes through on the coins left, then the run fails.
 */
export function purchasesTogether(state: BotWorldState, trades: readonly Trade[]): BuyTrade[] {
    const out: BuyTrade[] = [];
    const names = new Set<string>();
    let coins = countItems(state, COINS);
    let free = INVENTORY_SLOTS - state.inventory.length;
    for (const t of trades) {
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
