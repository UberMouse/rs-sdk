// What a shop stocks by itself, which an Iron Man account is held to (learnings/ironman.md): an item it only has because
// a player sold it ends the account's status at the first unit, and a shelf fuller than the shop's own sells below the
// normal price, which adds up to a limit for life. The client is told the shelf, not the default stock: that is read
// from the server's own inventory configs, by the shop's layout (its own items fill the first slots, in order, and keep
// them at count 0; what players sell goes behind them).
import type { BotWorldState, ShopItem } from '../../sdk/types';
import { readConfigs } from '../../wiki/world/sources/configs';
import { readScripts } from '../../wiki/world/sources/triggers';
import { configId } from './packs';
import { LIFE, mayStillSave } from './shop-ledger';

/** What a shop charges, in thousandths of an item's cost: at its default count, and less for each unit over it. */
export interface Prices {
    sellMultiplier: number;
    haggle: number;
}

interface Layout {
    name: string;
    /** The titles it is opened under, and what it charges under each: more than one where two keepers differ. */
    titles: Map<string, Prices[]>;
    /** In slot order: obj id, default count, and the ticks after which a unit over that count goes (0: it stays). */
    stock: { id: number; count: number; rate: number }[];
}

let read: Layout[] | undefined;

/** shopkeeper.param's defaults for `shop_sell_multiplier` and `shop_delta`. */
const DEFAULTS: Prices = { sellMultiplier: 100, haggle: 10 };

/** The titles each inventory is opened as a shop under, with the prices: its keepers' (`owned_shop`, ...) and the scripts'. */
function shopTitles(): Map<string, Map<string, Prices[]>> {
    const out = new Map<string, Map<string, Prices[]>>();
    const add = (inv: string, title: string, prices: Prices) => {
        const titles = out.get(inv) ?? new Map<string, Prices[]>();
        const had = titles.get(title) ?? [];
        if (!had.some(p => p.haggle === prices.haggle && p.sellMultiplier === prices.sellMultiplier)) had.push(prices);
        out.set(inv, titles.set(title, had));
    };
    for (const npc of readConfigs('npc').values()) {
        // where one is given twice the server keeps the last
        const params = (name: string) =>
            (npc.param ?? []).filter(p => p.startsWith(`${name},`)).map(p => p.slice(name.length + 1));
        const prices = {
            sellMultiplier: Number(params('shop_sell_multiplier').at(-1) ?? DEFAULTS.sellMultiplier),
            haggle: Number(params('shop_delta').at(-1) ?? DEFAULTS.haggle),
        };
        for (const inv of params('owned_shop')) add(inv, params('shop_title').at(-1) ?? '', prices);
    }
    for (const [, text] of readScripts())
        for (const m of text.matchAll(/~openshop\((\w+),\s*\d+,\s*(\d+),\s*(\d+),\s*"([^"]*)"\)/g))
            add(m[1]!, m[4]!, { sellMultiplier: Number(m[2]), haggle: Number(m[3]) });
    return out;
}

/** Every shop with stock of its own. Read once, on first use: the shop task does it before it sets out. */
export function shopLayouts(): readonly Layout[] {
    if (read) return read;
    read = [];
    const titles = shopTitles();
    for (const [name, config] of readConfigs('inv')) {
        // opened on a free world only; it would pass for a members' one that has more
        if (name.endsWith('_free')) continue;
        const stock: Layout['stock'] = [];
        for (let n = 1; config[`stock${n}`]; n++) {
            const [obj = '', count, rate] = config[`stock${n}`]![0]!.split(',').map(v => v.trim());
            // World.ts moves nothing on a line without a rate, or in a shop that does not restock
            const drains = config.restock?.[0] === 'yes' ? Number(rate ?? 0) : 0;
            stock.push({ id: configId('obj', obj) ?? -1, count: Number(count), rate: drains });
        }
        const opened = titles.get(name);
        if (stock.length && opened) read.push({ name, titles: opened, stock });
    }
    return read;
}

type OpenShop = Pick<BotWorldState['shop'], 'title' | 'shopItems'>;

/** The layouts the open shop may have: of those that fit, the ones of its title; else, of all, the longest. */
function layoutsOf({ title, shopItems }: OpenShop): Layout[] {
    const at = new Map(shopItems.map(i => [i.slot, i.id]));
    const fits = shopLayouts().filter(l => l.stock.every((s, slot) => at.get(slot) === s.id));
    // The title first: what players sold to a shop can make up the rest of a longer one's layout.
    const named = fits.filter(f => f.titles.has(title));
    if (named.length) return named;
    const longest = Math.max(...fits.map(l => l.stock.length));
    return fits.filter(f => f.stock.length === longest);
}

/**
 * The default stock of the open shop by item id, or null for a layout no shop has. Where more than one fits (three
 * herblore shops), an item's lowest count holds; and of a shop that has two stocks under one title (the Regicide
 * quartermaster's, before and after the quest) the smaller: what players sold to it may make up the larger.
 */
export function defaultStock(shop: OpenShop): Map<number, number> | null {
    const layouts = layoutsOf(shop);
    if (!layouts.length) return null;
    const out = new Map<number, number>();
    for (const { stock } of layouts)
        for (const { id } of stock)
            out.set(id, Math.min(...layouts.map(l => l.stock.find(i => i.id === id)?.count ?? 0)));
    return out;
}

/**
 * What the open shop may charge, by the server's configs; none for a shop that no config fits. Not by what the client says
 * (`shopConfig`): the server does not send it `haggle` (shop.varp), so it says 10 for every shop, though most have 20 or 30.
 */
export function shopPrices(shop: BotWorldState['shop']): Prices[] {
    return layoutsOf(shop).flatMap(l => l.titles.get(shop.title) ?? [...l.titles.values()].flat());
}

/** What a unit costs with `over` more on the shelf than by default (shop.rs2 adjusted_item_cost_buying). */
function unitPrice(cost: number, sellMultiplier: number, haggle: number, over: number): number {
    const percent = Math.max(100, sellMultiplier - Math.min(1000, Math.max(-5000, over * haggle)));
    return Math.max(1, Math.floor((cost * percent) / 1000));
}

/**
 * The coins `amount` units cost less than at default stock, counted as the server does (Ironman.ts ironmanShopBuy): only
 * units at nine tenths of the normal price or less.
 */
export function shopAdvantage(
    line: Pick<ShopItem, 'count' | 'baseCost'>,
    base: number,
    amount: number,
    { sellMultiplier, haggle }: Prices,
): number {
    const normal = unitPrice(line.baseCost, sellMultiplier, haggle, 0);
    let sum = 0;
    for (let n = 0; n < amount && line.count - n > base; n++) {
        const paid = unitPrice(line.baseCost, sellMultiplier, haggle, line.count - n - base);
        if (paid * 10 <= normal * 9) sum += normal - paid;
    }
    return sum;
}

/**
 * The most ticks until `units` more of `line` are on the shelf, with nobody else buying; null where none come back, or the
 * shop is not known. The slowest of the shops that fit.
 */
export function refillTicks(shop: BotWorldState['shop'], line: Pick<ShopItem, 'id'>, units: number): number | null {
    const own = layoutsOf(shop).flatMap(l => l.stock.filter(i => i.id === line.id && i.count > 0));
    if (!own.length || own.some(i => i.rate <= 0 || i.count < units)) return null;
    return units * Math.max(...own.map(i => i.rate));
}

/** What `amount` units cost, the first with `line.count` on the shelf (shop.rs2 buy_item). */
export function orderCost(
    line: Pick<ShopItem, 'count' | 'baseCost'>,
    base: number,
    amount: number,
    { sellMultiplier, haggle }: { sellMultiplier: number; haggle: number },
): number {
    let sum = 0;
    for (let n = 0; n < amount; n++) sum += unitPrice(line.baseCost, sellMultiplier, haggle, line.count - n - base);
    return sum;
}

let costs: Map<number, { name: string; cost: number }> | undefined;
const found = new Map<string, ReturnType<typeof findLines>>();
/** The lines a shop of that title stocks by itself as `item`, with what a unit costs and the shop's prices. */
function linesOf(title: string, item: string) {
    const key = `${title}|${item.toLowerCase()}`;
    const lines = found.get(key) ?? findLines(title, item);
    found.set(key, lines);
    return lines;
}
function findLines(title: string, item: string) {
    costs ??= new Map(
        [...readConfigs('obj')].map(([obj, c]) => [
            configId('obj', obj) ?? -1,
            { name: (c.name?.[0] ?? '').toLowerCase(), cost: Number(c.cost?.[0] ?? 1) },
        ]),
    );
    const name = item.toLowerCase();
    return shopLayouts().flatMap(l =>
        l.stock.flatMap(s => {
            const obj = costs!.get(s.id);
            return obj?.name === name
                ? (l.titles.get(title) ?? []).map(prices => ({ base: s.count, rate: s.rate, cost: obj.cost, prices }))
                : [];
        }),
    );
}

/** Whether the shop titled `title` stocks `item` by itself. */
export const stocks = (title: string, item: string): boolean => linesOf(title, item).length > 0;
/** How many are on that shelf now, seen with `count` `ago` ticks ago, if nobody bought since. */
export const shelfNow = (title: string, item: string, { count, ago }: { count: number; ago: number }): number =>
    Math.min(...linesOf(title, item).map(l => Math.min(l.base, count + (l.rate > 0 ? Math.floor(ago / l.rate) : 0))));

/**
 * What `amount` of `item` cost in the shop titled `title` with `count` on its shelf (default: full), at the dearest that
 * fits. Units past the shelf are bought as they come back, one on it. Throws for an item that shop does not stock.
 */
export function costAt(title: string, item: string, amount: number, count = Infinity): number {
    const lines = linesOf(title, item);
    if (!lines.length) throw new Error(`"${title}" does not stock ${item}`);
    return Math.max(
        ...lines.map(({ base, cost, prices }) => {
            const there = Math.min(count, base);
            const now = Math.min(amount, there);
            return (
                orderCost({ count: there, baseCost: cost }, base, now, prices) +
                (amount - now) * orderCost({ count: 1, baseCost: cost }, base, 1, prices)
            );
        }),
    );
}

/** The coins `amount` of the open shop's own `line` cost less than normal; Infinity without prices to work it out from. */
export function orderAdvantage(shop: BotWorldState['shop'], line: ShopItem, amount: number): number {
    const base = defaultStock(shop)?.get(line.id) ?? 0;
    if (line.count <= base) return 0;
    // The most of the prices that fit. Without any, or from a client that says none, any surplus is taken for too much.
    const prices = shop.shopConfig ? shopPrices(shop) : [];
    return prices.length ? Math.max(...prices.map(p => shopAdvantage(line, base, amount, p))) : Infinity;
}

/** More on the shelf than this over the default, and no price falls any further (1‰ a unit is the smallest step). */
const FULLEST = 1000;
/**
 * The most `amount` units of the open shop's own `line` can save, whatever anyone sells to the shelf first: a price never
 * falls under a tenth. 0 for a line or a shop that is not known: a purchase there is refused as it is (`buyRefusal`).
 */
export function mostSaved(shop: BotWorldState['shop'], line: ShopItem, amount: number): number {
    const base = defaultStock(shop)?.get(line.id);
    if (!base || !shop.shopConfig) return 0;
    return orderAdvantage(shop, { ...line, count: base + FULLEST + amount }, amount);
}
/** An item that can cost the status by one unit: accepted, as it can be bought no safer (learnings/ironman.md). */
export const isDear = (shop: BotWorldState['shop'], line: ShopItem): boolean => mostSaved(shop, line, 1) > LIFE;

export interface BuyRefusal {
    reason: 'unstocked' | 'overstocked' | 'status-at-risk' | 'status-in-doubt';
    message: string;
}

/**
 * Why an Iron Man must not buy `amount` of the open shop's `line`, or null. A shop no config fits is let through here;
 * `strict`, which the live driver asks for, refuses it.
 */
export function buyRefusal(
    shop: BotWorldState['shop'],
    line: ShopItem,
    amount: number,
    strict = false,
): BuyRefusal | null {
    const stock = defaultStock(shop);
    if (!stock) {
        if (!strict) return null;
        return {
            reason: 'unstocked',
            message: `what ${shop.title} stocks by itself is not known: ${line.name} not bought`,
        };
    }
    const base = stock.get(line.id) ?? 0;
    // listed at 0 is unstocked to the server too
    if (base <= 0)
        return {
            reason: 'unstocked',
            message: `${shop.title} does not stock ${line.name} by itself: a player sold it, and an Iron Man may not buy it`,
        };
    const gain = orderAdvantage(shop, line, amount);
    if (gain <= mayStillSave(shop.title, line.id)) return null;
    return {
        reason: 'overstocked',
        message: `${shop.title} has ${line.count} ${line.name}, over its own ${base}: ${amount} would cost ${Number.isFinite(gain) ? `${gain} coins ` : ''}less than normal, which counts against an Iron Man`,
    };
}

/**
 * The most ticks until `amount` of an overstocked `line` may be bought, if nobody sells more of it. Null when it is not
 * overstocked, its surplus stays, or that takes over `limit`.
 */
export function surplusTicks(
    shop: BotWorldState['shop'],
    line: ShopItem,
    amount: number,
    limit: number,
): number | null {
    if (buyRefusal(shop, line, amount)?.reason !== 'overstocked') return null;
    const rates = layoutsOf(shop).map(l => l.stock.find(i => i.id === line.id)?.rate ?? 0);
    if (!rates.length || rates.includes(0)) return null;
    const rate = Math.max(...rates);
    for (let gone = 1; gone * rate <= limit; gone++)
        if (!buyRefusal(shop, { ...line, count: line.count - gone }, amount)) return gone * rate;
    return null;
}
