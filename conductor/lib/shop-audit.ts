// What an Iron Man's purchases really saved. A purchase is judged and counted on the newest state (core/drivers/live.ts),
// but another player may sell to the shelf before the server reads it: it is then cheaper than judged, and counts against
// the account. The coins paid tell. Not by their sum against the normal price: past the surplus the units cost more than
// normal, which hides it. The units of one tick are bought in a row, so the coins say how full the shelf was at the first
// of them, and with that each unit's price is known, as shop.rs2 and Ironman.ts work it out. Where they do not (two dumps
// between two states, a sale in the same tick), the worst is held back at once and the server asked for its own sum.
import type { BotWorldState, ShopItem } from '../../sdk/types';
import { type IronmanStatus, tellLedger } from './ironman-status';
import {
    answerWanted,
    asked,
    countDoubt,
    countLanded,
    giveUpWaiting,
    keepPrices,
    pricesAsked,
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
/** The shelves of the open shop (shop_template:inv), and the option that has the server say an item's price. */
const SHELVES = 3900;
const PRICE_OPTION = 1;
/** Ticks after which another price is asked for while the last has not come. */
const PRICE_AGAIN_TICKS = 10;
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
    /** The tick of the last send, and its number among all of this process. */
    at: number;
    seq: number;
    /** Counted before the sends, and by the coins paid since. */
    counted: number;
    saved: number;
}

/** What the audit reads of the SDK. */
export interface PurchaseSource {
    getState(): BotWorldState | null;
    onStateUpdate(listener: (s: BotWorldState) => void): () => void;
    sendClickComponentWithOption(component: number, option: number, slot: number): Promise<unknown>;
}
/** What was sent by `tick` is waited for no longer. A lower tick is a new client's. */
const gone = (s: BotWorldState, tick: number): boolean => s.tick < tick || s.tick - tick > LANDS_WITHIN_TICKS;
/** The last message seen (GameMessage.observationId). */
const newest = (s: BotWorldState | null): number =>
    Math.max(0, ...(s?.gameMessages ?? []).map(m => m.observationId ?? 0));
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
    let askedAt = -Infinity;
    // No number of ticks says that a packet given up is lost. The server reads a connection's packets in order, so it is
    // when something sent after it has been answered, and only the server says a price; or when a new login has taken the
    // connection's place. Nothing is asked for unless a packet was given up.
    let seq = 0;
    /** The last packet given up. */
    let strayTo = 0;
    /** The units given up, by item. What an earlier process gave up may be any, of any item. */
    const givenUp = new Map<number, number>();
    let inherited = strayMayLand();
    /** The prices asked for and not said yet. An earlier process's (seq 0) come first and prove nothing of what it sent after. */
    let prices = pricesAsked().map(name => ({ seq: 0, name, at: -Infinity }));
    const kept = () => keepPrices(prices.map(p => p.name));
    let heard = newest(last);
    /** The first tick of a new login, until what was sent before has had time to land. */
    let newLogin: number | null = null;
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
                if (s.source !== 'live') throw new Error('the server knows the account from its database only');
                failed = false;
                tellLedger(s, before);
            })
            .catch(e => {
                serverSum(null);
                if (!failed) o.warn(`coins saved in shops not read, asked again when it matters: ${errMessage(e)}`);
                failed = true;
            });
    };
    const askPrice = (s: BotWorldState) => {
        const at = prices.at(-1);
        if (!s.shop.isOpen || (at && at.seq > strayTo && s.tick - at.at < PRICE_AGAIN_TICKS)) return;
        // of an item not asked about yet, so that its answer is told from an earlier one's
        const there = s.shop.shopItems.filter(i => i.count > 0);
        const line = there.find(i => !prices.some(p => p.name === i.name)) ?? there[0];
        if (!line) return;
        prices.push({ seq: ++seq, name: line.name, at: s.tick });
        if (!kept()) return void prices.pop();
        sdk.sendClickComponentWithOption(SHELVES, PRICE_OPTION, line.slot).catch(() => {});
    };
    /** Whether the server has dealt with all that was given up. */
    const strayDone = (s: BotWorldState): boolean => {
        const said = s.gameMessages
            .filter(m => m.type === 0 && (m.observationId ?? 0) > heard)
            .sort((a, b) => a.observationId! - b.observationId!);
        heard = Math.max(heard, newest(s));
        let upTo = 0;
        for (const m of said) {
            const i = prices.findIndex(p => m.text.startsWith(`${p.name}: currently costs `));
            if (i < 0) continue;
            upTo = prices[i]!.seq;
            prices = prices.slice(i + 1);
        }
        if (said.length) kept();
        return upTo > strayTo;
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
        const asIs = shopPrices(arrived[0]!.b.shop);
        const landed = arrived.map(a => a.l);
        const paid = countItemId(was, COINS) - countItemId(s, COINS);
        const saved = savedByPaid(landed, paid, asIs);
        for (const [i, { b, l }] of arrived.entries()) {
            // these land first, in the order they were sent: taken for the later ones, those would pass for landed
            const old = inherited ? l.units : Math.min(l.units, givenUp.get(b.line.id) ?? 0);
            givenUp.set(b.line.id, Math.max(0, (givenUp.get(b.line.id) ?? 0) - old));
            b.units -= l.units - old;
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
        const most = landed.reduce((n, l) => n + Math.max(0, ...asIs.map(p => mostPossible(l, p))), 0);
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
                b.seq = ++seq;
                b.counted += counted;
            } else {
                const base = defaultStock(s.shop)?.get(line.id) ?? 0;
                sent.set(line.id, { shop: s.shop, line, base, units, at: s.tick, seq: ++seq, counted, saved: 0 });
            }
            purchasesUnderWay(worst(), true);
        },
    });
    sdk.onStateUpdate(s => {
        const was = last;
        last = s;
        // what was said before the first state seen answers nothing of now
        if (!was) heard = newest(s);
        if (was && s.tick < was.tick) {
            newLogin = s.tick;
            prices = [];
            kept();
            heard = 0;
        }
        if (sent.size && was) {
            settle(was, s);
            const all = worst();
            // what was sent and did not land in time may do so yet, or has unseen (a new login)
            let late = false;
            for (const [id, b] of sent) {
                if (b.units > 0 && !gone(s, b.at)) continue;
                sent.delete(id);
                if (b.units <= 0) continue;
                doubtful = late = true;
                strayTo = Math.max(strayTo, b.seq);
                givenUp.set(id, (givenUp.get(id) ?? 0) + b.units);
            }
            const left = worst();
            giveUpWaiting(all - left, late);
            purchasesUnderWay(left, sent.size > 0);
        }
        const done = strayDone(s) || (newLogin !== null && s.inGame && gone(s, newLogin));
        if (done) {
            newLogin = null;
            givenUp.clear();
            inherited = false;
        }
        if (strayMayLand()) {
            if (done) {
                strayLanded();
                purchasesUnderWay(worst(), sent.size > 0);
            } else askPrice(s);
        }
        if (sent.size) return;
        // the server's sum has all of them only now: an answer before settles nothing that is in doubt
        const settles = doubtful && !strayMayLand();
        const again = answerWanted() && (s.tick < askedAt || s.tick - askedAt >= ASK_AGAIN_TICKS);
        if (!settles && !again) return;
        if (settles) doubtful = false;
        askedAt = s.tick;
        ask();
    });
}
