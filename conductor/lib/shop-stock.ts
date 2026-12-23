// What a shop stocks by itself, which an Iron Man account is held to (learnings/ironman.md): an item it only has because
// a player sold it ends the account's status at the first unit, and a shelf fuller than the shop's own sells below the
// normal price, which adds up to a limit for life. The client is told the shelf, not the default stock: that is read
// from the server's own inventory configs, by the shop's layout (its own items fill the first slots, in order, and keep
// them at count 0; what players sell goes behind them).
import type { BotWorldState, ShopItem } from '../../sdk/types';
import { readConfigs } from '../../wiki/world/sources/configs';
import { readScripts } from '../../wiki/world/sources/triggers';
import { configId } from './packs';

interface Layout {
    name: string;
    /** The titles it is opened under. */
    titles: Set<string>;
    /** Obj ids and default counts, in slot order. */
    stock: { id: number; count: number }[];
}

let read: Layout[] | undefined;

/** The titles each inventory is opened as a shop under: its keepers' (`owned_shop`, `shop_title`) and the scripts'. */
function shopTitles(): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    const add = (inv: string, title: string) => out.set(inv, (out.get(inv) ?? new Set()).add(title));
    for (const npc of readConfigs('npc').values()) {
        const param = (name: string) => npc.param?.find(p => p.startsWith(`${name},`))?.slice(name.length + 1);
        const inv = param('owned_shop');
        if (inv) add(inv, param('shop_title') ?? '');
    }
    for (const [, text] of readScripts())
        for (const m of text.matchAll(/~openshop\((\w+),.*"([^"]*)"\)/g)) add(m[1]!, m[2]!);
    return out;
}

/** Every shop with stock of its own. Read once, on first use: the shop task does it before it sets out. */
export function shopLayouts(): readonly Layout[] {
    if (read) return read;
    read = [];
    const titles = shopTitles();
    for (const [name, config] of readConfigs('inv')) {
        const stock: Layout['stock'] = [];
        for (let n = 1; config[`stock${n}`]; n++) {
            const [obj = '', count] = config[`stock${n}`]![0]!.split(',').map(v => v.trim());
            stock.push({ id: configId('obj', obj) ?? -1, count: Number(count) });
        }
        const opened = titles.get(name);
        if (stock.length && opened) read.push({ name, titles: opened, stock });
    }
    return read;
}

/**
 * The default stock of the open shop by item id, or null for a layout no shop has. Where more than one fits, it
 * is the one of that title; else the longest, and of equal ones (three herblore shops) an item's lowest count holds.
 */
export function defaultStock({
    title,
    shopItems,
}: Pick<BotWorldState['shop'], 'title' | 'shopItems'>): Map<number, number> | null {
    const at = new Map(shopItems.map(i => [i.slot, i.id]));
    const fits = shopLayouts().filter(l => l.stock.every((s, slot) => at.get(slot) === s.id));
    if (!fits.length) return null;
    // The title first: what players sold to a shop can make up the rest of a longer one's layout.
    const named = fits.filter(f => f.titles.has(title));
    const likely = named.length ? named : fits;
    const longest = Math.max(...likely.map(l => l.stock.length));
    const out = new Map<number, number>();
    for (const l of likely.filter(f => f.stock.length === longest))
        for (const { id, count } of l.stock) out.set(id, Math.min(count, out.get(id) ?? count));
    return out;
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
    { sellMultiplier, haggle }: { sellMultiplier: number; haggle: number },
): number {
    const normal = unitPrice(line.baseCost, sellMultiplier, haggle, 0);
    let sum = 0;
    for (let n = 0; n < amount && line.count - n > base; n++) {
        const paid = unitPrice(line.baseCost, sellMultiplier, haggle, line.count - n - base);
        if (paid * 10 <= normal * 9) sum += normal - paid;
    }
    return sum;
}

/** What one order may gain on the normal prices: 1,000 coins over the account's life end its status. */
const ADVANTAGE_PER_ORDER = 5;
/** From this much gained in all, no order may gain anything. */
const ADVANTAGE_SPENT = 500;
let gained = 0;
/** What the server says the account has gained so far (`shopAdvantageGp`). */
export const setShopAdvantage = (coins: number): void => void (gained = coins);

export interface BuyRefusal {
    reason: 'unstocked' | 'overstocked';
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
    if (line.count <= base) return null;
    // no prices to work it out from: taken for too much
    const gain = shop.shopConfig ? shopAdvantage(line, base, amount, shop.shopConfig) : Infinity;
    if (gain <= (gained >= ADVANTAGE_SPENT ? 0 : ADVANTAGE_PER_ORDER)) return null;
    return {
        reason: 'overstocked',
        message: `${shop.title} has ${line.count} ${line.name}, over its own ${base}: ${amount} would cost ${Number.isFinite(gain) ? `${gain} coins ` : ''}less than normal, which counts against an Iron Man`,
    };
}
