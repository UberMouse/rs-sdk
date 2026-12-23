// What an Iron Man's purchases really saved. A purchase is judged and counted on the newest state (core/drivers/live.ts),
// but another player may sell to the shelf before the server reads it: it is then cheaper than judged, and counts against
// the account. The coins paid tell. Not by their sum against the normal price: past the surplus the units cost more than
// normal, which hides it. The units of one tick are bought in a row, so the coins say how full the shelf was at the first
// of them, and with that each unit's price is known, as shop.rs2 and Ironman.ts work it out. Where they do not (two dumps
// between two states, a sale in the same tick), the worst is held back at once and the server asked for its own sum.
import type { BotWorldState, ShopItem } from '../../sdk/types';
import type { IronmanStatus } from './ironman-status';
import {
    answerWanted,
    asked,
    countDoubt,
    countLanded,
    giveUpWaiting,
    hasNoStatus,
    purchasesUnderWay,
    serverSum,
    strayLanded,
    strayMayLand,
} from './shop-ledger';
import { defaultStock, mostSaved, orderCost, type Prices, shopAdvantage, shopPrices } from './shop-stock';
import { countItemId, errMessage } from './util';

const COINS = 995;
/** Ticks after the last send in which a purchase may land: later gains of the item have another cause. */
const LANDS_WITHIN_TICKS = 10;
/** Ticks after which the server is asked again while something waits for its answer. */
const ASK_AGAIN_TICKS = 50;

type Shop = BotWorldState['shop'];

/** Units of an item that arrived between two states. */
export interface Landed {
    line: Pick<ShopItem, 'id' | 'count' | 'baseCost'>;
    /** What the shop stocks by itself. */
    base: number;
    units: number;
    /** The shelf in the first state (`line.count`) and in the second; null once the shop is shut. */
    after: number | null;
}

const costAt = (l: Landed, shelf: number, p: Prices) =>
    orderCost({ count: shelf, baseCost: l.line.baseCost }, l.base, l.units, p);
const savedAt = (l: Landed, shelf: number, p: Prices) =>
    shopAdvantage({ count: shelf, baseCost: l.line.baseCost }, l.base, l.units, p);

/** The shelves the states speak for: as it was, or as it is now if nobody came after us. */
const seenShelves = (l: Landed): number[] => [l.line.count, ...(l.after === null ? [] : [l.after + l.units])];
/** And those with a unit restocked or drained in between. */
const nearShelves = (l: Landed): number[] => [...new Set(seenShelves(l).flatMap(n => [n, n + 1, n - 1]))];
/** Any shelf the units can have come from, up to where the price falls no further. */
function anyShelf(l: Landed, p: Prices): number[] {
    const least = Math.max(l.units, Math.min(l.line.count, l.after ?? l.line.count) - 500);
    const most = l.base + l.units + Math.ceil(1000 / Math.max(1, p.haggle));
    return Array.from({ length: Math.max(0, most - least + 1) }, (_, i) => least + i);
}

/** The most each item saved over the choices of a shelf for each that cost `paid` in all; null when none does. */
function bestFit(landed: readonly Landed[], shelves: readonly number[][], paid: number, p: Prices): number[] | null {
    const choices = landed.map((l, i) => {
        const real = shelves[i]!.filter(shelf => shelf >= l.units);
        return real.map(shelf => ({ cost: costAt(l, shelf, p), saved: savedAt(l, shelf, p) }));
    });
    let best: { sum: number; each: number[] } | null = null;
    const choose = (i: number, left: number, each: number[]): void => {
        if (left < 0) return;
        const choice = choices[i];
        if (!choice) {
            const sum = total(each);
            if (left === 0 && (!best || sum > best.sum)) best = { sum, each };
            return;
        }
        for (const c of choice) choose(i + 1, left - c.cost, [...each, c.saved]);
    };
    choose(0, paid, []);
    return best && (best as { each: number[] }).each;
}

/**
 * What the server counted for each of the items that arrived in one tick for `paid` coins in all, or null where that cannot
 * be told. The shelves the states show are believed first; of one item alone the coins then say which shelf it was, while of
 * several a wrong one may fit as well.
 */
function savedAtPrices(landed: readonly Landed[], paid: number, prices: Prices): number[] | null {
    const seen =
        bestFit(landed, landed.map(seenShelves), paid, prices) ??
        bestFit(landed, landed.map(nearShelves), paid, prices);
    if (seen || landed.length > 1) return seen;
    return bestFit(
        landed,
        landed.map(l => anyShelf(l, prices)),
        paid,
        prices,
    );
}

const total = (n: readonly number[]) => n.reduce((a, b) => a + b, 0);
/** The same over the prices the shop may have: the most of those that fit what was paid. */
export function savedByPaid(landed: readonly Landed[], paid: number, prices: readonly Prices[]): number[] | null {
    return prices
        .flatMap(p => [savedAtPrices(landed, paid, p) ?? []])
        .filter(each => each.length === landed.length)
        .reduce<number[] | null>((most, each) => (!most || total(each) > total(most) ? each : most), null);
}

/** The most `units` can save: all at the lowest price there is. */
const mostPossible = (l: Landed, p: Prices): number =>
    savedAt(l, l.base + l.units + Math.ceil(1000 / Math.max(1, p.haggle)), p);

/** An item with packets under way. */
interface Sent {
    shop: Shop;
    line: ShopItem;
    base: number;
    /** Asked for and not arrived. */
    units: number;
    /** The tick of the last send. */
    at: number;
    /** Counted before the sends, and by the coins paid since. */
    counted: number;
    saved: number;
}

/** What the audit reads of the SDK. */
export interface PurchaseSource {
    getState(): BotWorldState | null;
    onStateUpdate(listener: (s: BotWorldState) => void): () => void;
}
/** What was sent by `tick` has landed by `s`, or never will. A lower tick is a new client's. */
const gone = (s: BotWorldState, tick: number): boolean => s.tick < tick || s.tick - tick > LANDS_WITHIN_TICKS;
interface Audit {
    sent(s: BotWorldState, line: ShopItem, units: number, counted: number): void;
}
const audits = new WeakMap<object, Audit>();

/** A purchase of a live run on `sdk` goes out, judged on `s` and counted for `counted` coins. */
export const noteBuy = (sdk: object, s: BotWorldState, line: ShopItem, units: number, counted: number): void =>
    audits.get(sdk)?.sent(s, line, units, counted);

/**
 * Watches the purchases on `sdk` for the life of the process. Started before a run's driver, so that what a purchase saved
 * is counted before the run sees the state it landed on and sends the next.
 */
export function auditPurchases(
    sdk: PurchaseSource,
    o: { read(): Promise<IronmanStatus>; warn(line: string): void },
): void {
    const sent = new Map<number, Sent>();
    let last = sdk.getState();
    /** The server's own sum is the better one: at the start, and once something was sold to a shelf meanwhile. */
    let doubtful = true;
    /** The first state's tick, or that on which packets were given up: what was sent before lands soon after, or not at all. */
    let start: number | null = null;
    let askedAt = 0;
    /** The last question had no answer: the next failure is not said again. */
    let failed = false;
    /** What the units under way may save at worst, besides what was counted of them. */
    const worst = () =>
        [...sent.values()].reduce((n, b) => {
            const ahead = Math.max(0, b.counted - b.saved);
            return n + Math.max(0, mostSaved(b.shop, b.line, Math.max(0, b.units)) - ahead);
        }, 0);
    const ask = () => {
        const before = asked();
        o.read()
            .then(s => {
                failed = false;
                if (!s.ironman) hasNoStatus();
                serverSum(s.shopAdvantageGp, before);
            })
            .catch(e => {
                serverSum(null);
                if (!failed) o.warn(`coins saved in shops not read, asked again when it matters: ${errMessage(e)}`);
                failed = true;
            });
    };
    const settle = (was: BotWorldState, s: BotWorldState) => {
        const arrived = [...sent.values()].flatMap(b => {
            const units = countItemId(s, b.line.id) - countItemId(was, b.line.id);
            if (units <= 0) return [];
            const shelf = (st: BotWorldState) => st.shop.shopItems.find(i => i.id === b.line.id)?.count;
            const before = (was.shop.isOpen ? shelf(was) : undefined) ?? b.line.count;
            const after = (s.shop.isOpen ? shelf(s) : undefined) ?? null;
            return [{ b, l: { line: { ...b.line, count: before }, base: b.base, units, after } }];
        });
        if (!arrived.length) return;
        const prices = shopPrices(arrived[0]!.b.shop);
        const landed = arrived.map(a => a.l);
        const paid = countItemId(was, COINS) - countItemId(s, COINS);
        const saved = savedByPaid(landed, paid, prices);
        for (const [i, { b, l }] of arrived.entries()) {
            b.units -= l.units;
            if (!saved) continue;
            b.saved += saved[i]!;
            const more = b.saved - b.counted;
            if (more <= 0) continue;
            b.counted = b.saved;
            doubtful = true;
            o.warn(`Iron Man: ${b.line.name} saved ${more} coins more than judged: others sold it to ${b.shop.title}`);
            countLanded(b.shop.title, b.line.id, more);
        }
        if (saved) return;
        doubtful = true;
        const most = landed.reduce((n, l) => n + Math.max(0, ...prices.map(p => mostPossible(l, p))), 0);
        const what = arrived.map(({ b, l }) => `${l.units} ${b.line.name}`).join(', ');
        o.warn(`Iron Man: ${what} for ${paid} coins: ${most} coins held back until the server says what was saved`);
        countDoubt(most);
    };
    audits.set(sdk, {
        sent(s, line, units, counted) {
            const b = sent.get(line.id);
            if (b) {
                b.units += units;
                b.at = s.tick;
                b.counted += counted;
            } else {
                const base = defaultStock(s.shop)?.get(line.id) ?? 0;
                sent.set(line.id, { shop: s.shop, line, base, units, at: s.tick, counted, saved: 0 });
            }
            purchasesUnderWay(worst());
        },
    });
    sdk.onStateUpdate(s => {
        const was = last;
        last = s;
        start ??= s.tick;
        if (sent.size && was) {
            settle(was, s);
            const all = worst();
            // what was sent and did not land in time may do so yet, or has unseen (a new login)
            let late = false;
            for (const [id, b] of sent) {
                if (b.units > 0 && !gone(s, b.at)) continue;
                sent.delete(id);
                if (b.units > 0) doubtful = late = true;
            }
            if (late) start = s.tick;
            const left = worst();
            giveUpWaiting(all - left, late);
            purchasesUnderWay(left);
        }
        if (strayMayLand() && gone(s, start)) strayLanded();
        // the server's sum has all of them only now
        if (sent.size || strayMayLand()) return;
        const again = answerWanted() && (s.tick < askedAt || s.tick - askedAt >= ASK_AGAIN_TICKS);
        if (!doubtful && !again) return;
        doubtful = false;
        askedAt = s.tick;
        ask();
    });
}
