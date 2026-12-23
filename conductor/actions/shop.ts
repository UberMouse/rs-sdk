// Ported from sdk/actions.ts openShop, closeShop, buyFromShop, sellToShop @ 4c2069cc0
// withShop is withModal (modal.ts) over openShop and closeShop, so an abort closes the shop before the guard's
// work runs. closeShop takes its per-attempt wait as a parameter so that close fits the interpreter's cleanup cap.
// buy is buyAll of one order: upstream waits for each Buy-10/5/1 packet; here the packets of any number of items
// go together, at most BATCH_PACKETS a send (the server reads five a tick), each send is confirmed from the
// inventory, only what is missing is sent again, and the shop can be closed with the last send.
// sell 'all' is the counted sale with the amount the shop lists at the start (Sell-10/5/1 packets).
import {
    classifyQuantity,
    MAX_SHOP_ACTION_PACKETS,
    MAX_SHOP_ACTION_QUANTITY,
    SHOP_ACTION_DEADLINE_MS,
    shortestNameMatch,
    nextShopStep,
    validateActionQuantity,
} from '../../sdk/action-quantity';
import type { BotAction, BotWorldState, InventoryItem, NearbyNpc, ShopItem } from '../../sdk/types';
import type { Op } from '../core/op';
import { BATCH_PACKETS, log, PACKETS_A_TICK, send, sendAll, ticks, wait } from '../core/op';
import {
    buyingUnanswered,
    dearMayGo,
    heldBack,
    leftInLife,
    lifeSettled,
    mayRisk,
    stopBuying,
    strayMayLand,
} from '../lib/shop-ledger';
import {
    type BuyRefusal,
    buyRefusal,
    defaultStock,
    isDear,
    mostSaved,
    orderAdvantage,
    surplusTicks,
} from '../lib/shop-stock';
import { stateLag } from '../lib/state-lag';
import { countItemId, INVENTORY_SLOTS, TICK_MS } from '../lib/util';
import { confirmBatch } from './confirm';
import type { ActionContext, Failure } from './context';
import { CANT_REACH, messageCursor, messageSince, messagesSince } from './messages';
import { type CloseModalResult, type ModalOps, type WithModalResult, withModal } from './modal';

/** bot.openShop's 10s timeout, in ticks. */
export const OPEN_SHOP_WAIT_TICKS = Math.ceil(10_000 / TICK_MS);
/** bot.closeShop's 5s wait for each close attempt, in ticks. */
export const CLOSE_SHOP_WAIT_TICKS = Math.ceil(5000 / TICK_MS);
/** buyFromShop's and a counted sellToShop's 5s wait for each packet to take effect, in ticks. */
export const SHOP_PACKET_WAIT_TICKS = Math.ceil(5000 / TICK_MS);
/** sellToShop('all')'s 3s wait for each packet to take effect, in ticks. */
export const SELL_ALL_PACKET_WAIT_TICKS = Math.ceil(3000 / TICK_MS);
/** The 60 s deadline of a multi-packet buy or sell, in ticks. */
export const SHOP_DEADLINE_TICKS = Math.ceil(SHOP_ACTION_DEADLINE_MS / TICK_MS);

const CANT_SELL = /can't sell this item/i;

export type OpenShopResult =
    | { ok: true; message: string }
    | Failure<'npc-not-found' | 'owner-robbed' | 'no-trade-option' | 'cant-reach' | 'send-failed' | 'timeout'>;
export type CloseShopResult = CloseModalResult;

type TradeFailure = 'invalid-amount' | 'shop-not-open' | 'item-not-found' | 'partial-fill' | 'send-failed' | 'timeout';
export type BuyResult =
    | { ok: true; amountBought: number; item: InventoryItem | undefined; message: string }
    | (Failure<TradeFailure | 'out-of-stock' | 'no-inventory-space' | BuyRefusal['reason']> & {
          amountBought: number;
          /** The server said the shelf ran out, and nothing else was in the way of any order. */
          ranOut?: true;
      });
export type SellResult =
    | { ok: true; amountSold: number; message: string }
    | (Failure<TradeFailure | 'rejected'> & { amountSold: number });

/** Why a robbed stall owner's shop stays shut (ActionContext.robbed). */
export const robbedText = (owner: string) => `${owner} remembers a theft from his stall and would call the guards`;

/** A trade target as a message names it: an item by name, a pattern or name as written. */
const targetLabel = (target: RegExp | string | { name: string }) =>
    typeof target === 'string' || target instanceof RegExp ? String(target) : target.name;

export const offersTrade = (n: NearbyNpc) => n.optionsWithIndex.some(o => /trade/i.test(o.text));

/** Reachable NPCs first (`reachable` unknown counts as reachable), then nearest. */
const byReachThenDistance = (a: NearbyNpc, b: NearbyNpc) =>
    Number(a.reachable === false) - Number(b.reachable === false) || a.distance - b.distance;

/**
 * The NPC matching `pattern` that a shop should be opened with: among several of one name (Dwarf, Man)
 * one offering Trade, reachable before not, then nearest; only when none offers Trade, the best named one.
 * Shared by `openShop` and the shop task's walk to the keeper, so both pick the same NPC.
 */
export function pickShopkeeper(npcs: readonly NearbyNpc[], pattern: string | RegExp): NearbyNpc | null {
    const ranked = [...npcs].sort(byReachThenDistance);
    return shortestNameMatch(ranked.filter(offersTrade), pattern) ?? shortestNameMatch(ranked, pattern);
}

/** The shopkeeper `target` names, or with none the nearest "Shop keeper", else the best NPC offering Trade. */
function findShopkeeper(s: BotWorldState, target: NearbyNpc | string | RegExp | undefined): NearbyNpc | null {
    if (typeof target === 'object' && !(target instanceof RegExp)) return target;
    const named = pickShopkeeper(s.nearbyNpcs, target ?? /shop\s*keeper/i);
    if (named || target !== undefined) return named;
    return [...s.nearbyNpcs].sort(byReachThenDistance).find(offersTrade) ?? null;
}

/**
 * Opens the shop by trading with `target` (a nearby NPC, or a name or pattern for one; none = the
 * nearest shopkeeper, else the nearest NPC with a Trade option), and waits for the shop to open. A
 * named target that does not match stays `npc-not-found`: trading with someone else would be worse.
 * Among several NPCs of that name the reachable one offering Trade is used, nearest first; only when
 * none offers it is the nearest named one returned, and the open fails `no-trade-option`.
 * Any open shop counts as open, so a caller that must trade with a particular one checks `shop.title`.
 * `trade` picks the option for a keeper of two shops (Razmire's Trade-Builders-Store); default the first Trade option.
 */
export function* openShop(
    ctx: ActionContext,
    target?: NearbyNpc | string | RegExp,
    trade: RegExp = /trade/i,
): Op<OpenShopResult> {
    const before = ctx.state();
    if (before.shop.isOpen) return { ok: true, message: `Shop already open: ${before.shop.title}` };
    const npc = findShopkeeper(before, target);
    if (!npc) {
        return {
            ok: false,
            reason: 'npc-not-found',
            message: target === undefined ? 'No nearby NPC with a Trade option' : `Shopkeeper not found: ${target}`,
        };
    }
    if (ctx.robbed(npc.name)) return { ok: false, reason: 'owner-robbed', message: robbedText(npc.name) };
    const tradeOption = npc.optionsWithIndex.find(o => trade.test(o.text));
    if (!tradeOption) return { ok: false, reason: 'no-trade-option', message: 'No trade option on NPC' };

    const cursor = messageCursor(before);
    const sent = yield* send({
        type: 'interactNpc',
        npcIndex: npc.index,
        optionIndex: tradeOption.opIndex,
        reason: `${tradeOption.text} ${npc.name}`,
    });
    if (!sent.success) {
        const cant = sent.reason === 'cant_reach';
        return { ok: false, reason: cant ? 'cant-reach' : 'send-failed', message: sent.message };
    }

    const cantReach = (s: BotWorldState) => messageSince(s, cursor, CANT_REACH) !== null;
    const w = yield* wait('shop open', s => s.shop.isOpen || cantReach(s), OPEN_SHOP_WAIT_TICKS);
    // The shop may have opened on a retry even after a can't-reach message, so it is checked first.
    if (w.state.shop.isOpen) return { ok: true, message: `Opened shop: ${w.state.shop.title}` };
    if (cantReach(w.state)) return { ok: false, reason: 'cant-reach', message: `Cannot reach ${npc.name}` };
    return { ok: false, reason: 'timeout', message: 'Timed out waiting for shop to open' };
}

/** The shop flag and the interface flag drop on separate frames, so both must be clear. */
const shopClosed = (s: BotWorldState) => !s.shop.isOpen && !s.interface.isOpen;

/**
 * Closes the shop, with a second try if the first shows no effect within `waitTicks`; already closed
 * is success. The second try gets one tick, so the whole close takes at most `waitTicks + 1` ticks.
 */
export function* closeShop(ctx: ActionContext, waitTicks = CLOSE_SHOP_WAIT_TICKS): Op<CloseShopResult> {
    if (shopClosed(ctx.state())) return { ok: true, message: 'Shop already closed' };
    const sent = yield* send({ type: 'closeShop', reason: 'close shop' });
    if (!sent.success) return { ok: false, reason: 'send-failed', message: sent.message };
    const w = yield* wait('shop closed', shopClosed, waitTicks);
    if (w.kind === 'met') return { ok: true, message: 'Shop closed' };
    const again = yield* send({ type: 'closeShop', reason: 'close shop (second attempt)' });
    if (!again.success) return { ok: false, reason: 'send-failed', message: again.message };
    const last = yield* ticks(1);
    if (shopClosed(last)) return { ok: true, message: 'Shop closed (second attempt)' };
    return {
        ok: false,
        reason: 'timeout',
        message: `Shop close timeout - shop.isOpen=${last.shop.isOpen}, interface.isOpen=${last.interface.isOpen}`,
    };
}

export type WithShopResult<T> = WithModalResult<T, Extract<OpenShopResult, { ok: false }>>;

/** The shop `target` keeps (see openShop) as withModal opens and closes it. */
const shopModal = (
    ctx: ActionContext,
    target: NearbyNpc | string | RegExp | undefined,
    trade?: RegExp,
): ModalOps<Extract<OpenShopResult, { ok: false }>> => ({
    name: 'shop',
    open: () => openShop(ctx, target, trade),
    close: waitTicks => closeShop(ctx, waitTicks),
    isOpen: s => s.shop.isOpen,
    isClosed: shopClosed,
    closeAction: reason => ({ type: 'closeShop', reason }),
});

/**
 * Runs `body` with the shop open (via `target`, see openShop) and closes it afterwards, however `body`
 * ends (withModal: an abort closes the shop before the guard's work runs, as an open shop hides the
 * inventory the low-HP guard would eat from). `closed` is the normal path's closeShop result; a failed
 * open is returned as is.
 */
export function* withShop<T>(
    ctx: ActionContext,
    target: NearbyNpc | string | RegExp | undefined,
    body: Op<T>,
    trade?: RegExp,
): Op<WithShopResult<T>> {
    return yield* withModal(ctx, shopModal(ctx, target, trade), body);
}

/** What buy and sell answer when no shop is open: nothing is sent. */
const SHOP_NOT_OPEN = { reason: 'shop-not-open', message: 'Shop is not open' } as const;

/** The item of `items` (shop stock or the inventory as the shop lists it) that `target` names. */
const resolveShopItem = (target: ShopItem | InventoryItem | string | RegExp, items: readonly ShopItem[]) =>
    typeof target === 'object' && !(target instanceof RegExp)
        ? (items.find(i => i.id === target.id) ?? null)
        : shortestNameMatch(items, target);

/** Sends in a row that bought nothing before the purchase is given up: the first, and one more. */
export const SHOP_ATTEMPTS = 2;
/** shop.rs2 buy_item: why less was bought than asked. Sending it again would get the same answer. */
const BUY_REFUSED = /enough coins|run out of stock|enough inventory space/i;

/** One line of a purchase: a shop item (or the shortest-named match of a name or pattern) and how many. */
export interface Order {
    target: ShopItem | string | RegExp;
    amount: number;
}

export interface BuyOptions {
    /**
     * Close the shop behind the last packet, in the same tick, and confirm with it shut. `target` and `trade` are withShop's, to
     * open it again should something be missing.
     */
    close?: { target: NearbyNpc | string | RegExp | undefined; trade?: RegExp };
}

/** An order being bought. */
export interface Buying {
    id: number;
    name: string;
    requested: number;
    before: number;
    /** Why the last packet did not leave the client. */
    refusedSend: string | null;
    /** Why no more of it may be bought. */
    refusal: BuyRefusal | null;
}

const boughtIn = (s: BotWorldState, b: Buying) => Math.max(0, countItemId(s, b.id) - b.before);

/** The order's line in the open shop, or the failure that stops it before anything is sent. */
function prepareOrder(s: BotWorldState, { target, amount }: Order): Buying | Extract<BuyResult, { ok: false }> {
    const valid = validateActionQuantity(amount, { max: MAX_SHOP_ACTION_QUANTITY });
    if (!valid.valid) return { ok: false, reason: 'invalid-amount', amountBought: 0, message: valid.message };
    if (!s.shop.isOpen) return { ok: false, ...SHOP_NOT_OPEN, amountBought: 0 };
    const shopItem = resolveShopItem(target, s.shop.shopItems);
    if (!shopItem) {
        return {
            ok: false,
            reason: 'item-not-found',
            amountBought: 0,
            message: `Item not found in shop: ${targetLabel(target)}`,
        };
    }
    // A shop lists every line it can ever sell; count is the live shelf stock.
    if (shopItem.count <= 0) {
        return { ok: false, reason: 'out-of-stock', amountBought: 0, message: `${shopItem.name} is out of stock` };
    }
    const { id, name } = shopItem;
    const refusal = buyRefusal(s.shop, shopItem, valid.amount);
    if (refusal) return { ok: false, ...refusal, amountBought: 0 };
    // The buy-wait times out identically for no coins, no stock and no free slot; a full inventory with
    // no stack of the item can never receive it, so that one is told apart up front.
    if (s.inventory.length >= INVENTORY_SLOTS && countItemId(s, id) === 0) {
        return {
            ok: false,
            reason: 'no-inventory-space',
            amountBought: 0,
            message: `No inventory space to buy ${name}`,
        };
    }
    return { id, name, requested: valid.amount, before: countItemId(s, id), refusedSend: null, refusal: null };
}

/** The longest a purchase waits for a shelf to lose what players sold to it. */
export const SURPLUS_WAIT_TICKS = 300;
/** The state may show a unit gone a tick or two after it went. */
const SURPLUS_SEEN_TICKS = 2;
/** After a wait begins, none begins again at the same shelf for this long: while others sell on it would never end. */
const SURPLUS_AGAIN_TICKS = 1000;
/** The waits begun, by shop and item. Kept across runs: a plan tries a refused purchase again in a new one. */
const surplusWaits = new Map<string, { began: number; until: number }>();
/** For tests: no shelf has been waited for. */
export const forgetSurplusWaits = (): void => surplusWaits.clear();

/**
 * Waits for the overstocked shelves of `orders` whose surplus is gone within SURPLUS_WAIT_TICKS; no tick passes when
 * there is none. A purchase cut off in the wait (low HP, an attack) goes on with what is left of it.
 */
function* waitOutSurplus(ctx: ActionContext, orders: readonly Order[]): Op<void> {
    const s = ctx.state();
    if (!s.shop.isOpen) return;
    const waiting: { id: number; amount: number }[] = [];
    let until = s.tick;
    for (const { target, amount } of orders) {
        const line = resolveShopItem(target, s.shop.shopItems);
        const need = line && surplusTicks(s.shop, line, amount, SURPLUS_WAIT_TICKS);
        if (!line || need === null) continue;
        const key = `${s.shop.title}|${line.id}`;
        let w = surplusWaits.get(key);
        // one that began at a later tick was another client's
        if (!w || s.tick < w.began || s.tick - w.began >= SURPLUS_AGAIN_TICKS) {
            w = { began: s.tick, until: s.tick + need + SURPLUS_SEEN_TICKS };
            surplusWaits.set(key, w);
        }
        if (s.tick >= w.until) continue;
        yield* log(`${line.name}: ${line.count} on the shelf, waiting up to ${w.until - s.tick} ticks for it to fall`);
        waiting.push({ id: line.id, amount });
        until = Math.max(until, w.until);
    }
    if (!waiting.length) return;
    const fallen = (st: BotWorldState) =>
        waiting.every(({ id, amount }) => {
            const line = st.shop.shopItems.find(i => i.id === id);
            return !line || !buyRefusal(st.shop, line, amount);
        });
    yield* wait('the shelf to fall', st => !st.shop.isOpen || fallen(st), until - s.tick);
}

/** The amounts the Buy options take. */
const SHOP_STEPS = [10, 5, 1];
/** What another player can sell to a shelf in one tick. */
const DUMP_A_TICK = 10 * PACKETS_A_TICK;

/**
 * What a send's packets for one item (their places in the send, and the units each asks for) would save if another player
 * had been selling it to the shop since the state they were judged on: the server reads PACKETS_A_TICK of ours a tick, and
 * as many of theirs first. `late`: ticks by which the state trails the server and the packets may be behind.
 */
export function dumpAdvantage(
    shop: BotWorldState['shop'],
    line: ShopItem,
    packets: readonly { at: number; units: number }[],
    late: number,
): number {
    // buyRefusal has no word on these either: the live driver refuses them
    if (!defaultStock(shop)?.get(line.id) || !shop.shopConfig) return 0;
    let bought = 0;
    let sum = 0;
    for (const { at, units } of packets) {
        const dumped = (Math.floor(at / PACKETS_A_TICK) + 1 + late) * DUMP_A_TICK;
        sum += orderAdvantage(shop, { ...line, count: line.count + dumped - bought }, units);
        bought += units;
    }
    return sum;
}

/**
 * The next round's packets: what is missing of each order in turn, as 10s, 5s and 1s, up to `limit`. Together only as much
 * as may be saved in all (lib/shop-ledger.ts) should a player fill the shelves up meanwhile, though one unit may always go;
 * and never as much as would end the account's status, however many sell however much. Only an item that can do so by one
 * unit is accepted, by itself. What a send leaves out goes in a later one.
 */
export function buyPackets(
    s: BotWorldState,
    buying: readonly Buying[],
    limit: number,
): { b: Buying; action: BotAction }[] {
    const out: { b: Buying; action: BotAction }[] = [];
    // any packet may come in a tick late
    const late = 1 + stateLag(s);
    let budget = mayRisk();
    let life = leftInLife();
    for (const b of buying) {
        const line = s.shop.shopItems.find(i => i.id === b.id);
        if (!line || line.count <= 0 || b.refusal) continue;
        if (isDear(s.shop, line)) {
            // one that has not landed may do so yet: never two
            if (out.length || boughtIn(s, b) >= b.requested || !dearMayGo(mostSaved(s.shop, line, 1))) continue;
            return [{ b, action: { type: 'shopBuy', slot: line.slot, amount: 1, reason: `buy ${b.name}` } }];
        }
        const packets: { at: number; units: number }[] = [];
        const risk = (units: number) => dumpAdvantage(s.shop, line, [...packets, { at: out.length, units }], late);
        // a dear item goes in smaller steps, all of the size its first may have
        const largest = SHOP_STEPS.find(n => risk(n) <= budget) ?? (out.length === 0 ? 1 : 0);
        if (!largest) continue;
        let units = 0;
        let placed = 0;
        // more than the shelf holds would never land, and pass for under way
        for (let left = Math.min(line.count, b.requested - boughtIn(s, b)); left > 0 && out.length < limit;) {
            let step = Math.min(largest, nextShopStep(left));
            while (step && mostSaved(s.shop, line, units + step) > life) step = SHOP_STEPS.find(n => n < step) ?? 0;
            if (!step) break;
            const more = risk(step);
            if (packets.length && more > budget) break;
            placed = more;
            packets.push({ at: out.length, units: step });
            out.push({ b, action: { type: 'shopBuy', slot: line.slot, amount: step, reason: `buy ${b.name}` } });
            left -= step;
            units += step;
        }
        budget -= placed;
        life -= mostSaved(s.shop, line, units);
    }
    // with more to come, a tick of the server's that is not full is better filled by the next send
    const full = out.length - (out.length % PACKETS_A_TICK);
    const asked = (b: Buying) =>
        out.reduce((n, p) => n + (p.b === b && p.action.type === 'shopBuy' ? p.action.amount : 0), boughtIn(s, b));
    return full && buying.some(b => !b.refusal && asked(b) < b.requested) ? out.slice(0, full) : out;
}

/** Ticks for the server to say the price asked for behind an earlier purchase: one, unless it is slow. */
const STRAY_WAIT_TICKS = 10;
/** Ticks for what is in doubt to be settled: what was sent lands or is given up (lib/shop-audit.ts), then the server is
 * asked, and twice more should it not answer. */
const DOUBT_WAIT_TICKS = 130;
/** What the shop has of an order that wants more and has not been refused. */
function onShelf(s: BotWorldState, b: Buying): ShopItem | undefined {
    if (b.refusal || boughtIn(s, b) >= b.requested) return undefined;
    return s.shop.shopItems.find(i => i.id === b.id && i.count > 0);
}

/**
 * Stops the orders of which not one unit may go out any more. Where the server's sum is settled the route stops with them;
 * else it is a failure like any other: the server may answer the next try.
 */
function stopAtRisk(s: BotWorldState, buying: readonly Buying[]): void {
    for (const b of buying) {
        const line = onShelf(s, b);
        if (!line) continue;
        const what = `not one ${b.name} bought at ${s.shop.title}`;
        if (!lifeSettled()) {
            const message = `${what}: the server has not said what earlier purchases saved (${heldBack()} coins in doubt)`;
            b.refusal = { reason: 'status-in-doubt', message };
            buyingUnanswered();
            continue;
        }
        const most = mostSaved(s.shop, line, 1);
        const message = `${what}: should others fill the shelf up first it could save ${most} coins, and ${leftInLife()} are left before the account, still an Iron Man, loses its status`;
        b.refusal = { reason: 'status-at-risk', message };
        stopBuying(message, most);
    }
}

/** Stops the orders whose shelf others have filled up since: what is missing would save too much. */
function stopOverstocked(s: BotWorldState, buying: readonly Buying[]): void {
    for (const b of buying) {
        const line = s.shop.shopItems.find(i => i.id === b.id);
        const missing = b.requested - boughtIn(s, b);
        if (line && missing > 0) b.refusal = buyRefusal(s.shop, line, missing);
    }
}

/** What an order came to as of `s`. */
function buyResult(s: BotWorldState, b: Buying, shut: boolean, ranOut: boolean): BuyResult {
    const amountBought = boughtIn(s, b);
    const quantity = classifyQuantity(b.requested, amountBought);
    if (quantity.complete) {
        return {
            ok: true,
            amountBought,
            item: s.inventory.find(i => i.id === b.id),
            message: `Bought ${b.name} x${amountBought}`,
        };
    }
    if (b.refusal) return { ok: false, ...b.refusal, amountBought };
    if (shut) {
        const closed = `Shop closed with ${b.name} x${amountBought} of ${b.requested} bought`;
        return { ok: false, reason: 'shop-not-open', amountBought, message: closed };
    }
    const short = `Bought ${b.name} x${amountBought} of ${b.requested} requested`;
    const empty = ranOut && { ranOut: true as const };
    if (quantity.partial) return { ok: false, reason: 'partial-fill', amountBought, message: short, ...empty };
    if (b.refusedSend !== null) return { ok: false, reason: 'send-failed', amountBought, message: b.refusedSend };
    const why = `Failed to buy ${b.name} (no coins, out of stock, or full inventory?)`;
    return { ok: false, reason: 'timeout', amountBought, message: why, ...empty };
}

/**
 * Buys every order with the shop open, sending their Buy-10/5/1 packets together, at most BATCH_PACKETS at a time,
 * and confirming each send from the inventory; what is missing when nothing more arrives is sent again,
 * unless the game said why not. Each order names a different item. The results are buy's, in the order of `orders`;
 * an order with nothing to send (not stocked, out of stock, no room) is answered at once and the rest still go.
 * An overstocked shelf that is soon back to normal is waited for first (waitOutSurplus).
 */
export function* buyAll(ctx: ActionContext, orders: readonly Order[], opts: BuyOptions = {}): Op<BuyResult[]> {
    yield* waitOutSurplus(ctx, orders);
    // what lands of an earlier purchase now would be taken for these, and they for still under way (lib/shop-audit.ts)
    if (strayMayLand() && ctx.state().shop.isOpen)
        yield* wait('what was sent before', st => !strayMayLand() || !st.shop.isOpen, STRAY_WAIT_TICKS);
    let s = ctx.state();
    const lines = orders.map(o => prepareOrder(s, o));
    const buying = lines.filter((l): l is Buying => 'id' in l);
    const cursor = messageCursor(s);
    const refused = (st: BotWorldState) => messageSince(st, cursor, BUY_REFUSED) !== null;
    const complete = (st: BotWorldState) => buying.every(b => boughtIn(st, b) >= b.requested);
    let deadline = s.tick + SHOP_DEADLINE_TICKS;
    /** The shop shut under us: not by a close of our own. */
    let shut = false;
    let closing = false;
    let empty = 0;
    let packets = 0;
    /** What was in doubt has been waited for. */
    let settled = false;
    while (!complete(s) && packets < MAX_SHOP_ACTION_PACKETS && s.tick < deadline) {
        if (!s.shop.isOpen) {
            if (!closing) break;
            const again = yield* openShop(ctx, opts.close?.target, opts.close?.trade);
            if (!again.ok) break;
            s = ctx.state();
        }
        const limit = Math.min(BATCH_PACKETS, MAX_SHOP_ACTION_PACKETS - packets);
        stopOverstocked(s, buying);
        const round = buyPackets(s, buying, limit);
        if (round.length === 0) {
            if (!lifeSettled() && !settled && buying.some(b => onShelf(s, b))) {
                const [left, held, from] = [leftInLife(), heldBack(), s.tick];
                yield* log(`${left} coins may be saved until what is in doubt is settled: waiting for it`);
                const more = () => lifeSettled() || leftInLife() > left || heldBack() < held;
                s = (yield* wait('what purchases saved', more, DOUBT_WAIT_TICKS)).state;
                deadline += Math.max(0, s.tick - from);
                settled = true;
                continue;
            }
            stopAtRisk(s, buying);
            break;
        }
        packets += round.length;
        settled = false;
        /** What each order holds once this send has landed. */
        const due = buying.map(b => {
            const steps = round.filter(p => p.b === b);
            const amount = steps.reduce((n, p) => n + (p.action.type === 'shopBuy' ? p.action.amount : 0), 0);
            return { b, held: boughtIn(s, b) + amount };
        });
        const landed = (st: BotWorldState) => due.every(d => boughtIn(st, d.b) >= d.held);
        // The close goes behind the send that asks for the last of it.
        closing = !!opts.close && due.every(d => d.held >= d.b.requested);
        const close: BotAction[] = closing ? [{ type: 'closeShop', reason: 'close shop' }] : [];
        const results = yield* sendAll([...round.map(p => p.action), ...close]);
        for (const [i, p] of round.entries()) if (!results[i]!.success) p.b.refusedSend = results[i]!.message;
        if (round.every((_, i) => !results[i]!.success)) {
            s = ctx.state();
            break;
        }

        const progress = (st: BotWorldState) => buying.map(b => boughtIn(st, b)).join();
        const unmoved = progress(s);
        const w = yield* confirmBatch(ctx, {
            label: `buy ${buying.map(b => b.name).join(', ')}`,
            packets: round.length,
            before: s,
            progress,
            done: (st, moved) =>
                closing
                    ? complete(st) && shopClosed(st)
                    : landed(st) ||
                      !st.shop.isOpen ||
                      // One packet buys what it can at once: nothing more of it is coming.
                      (round.length === 1 && moved),
            refused,
            packetWait: SHOP_PACKET_WAIT_TICKS,
        });
        s = w.state;
        if (refused(s) || (round.length === 1 && progress(s) !== unmoved && !landed(s))) break;
        empty = progress(s) === unmoved ? empty + 1 : 0;
        if (empty >= SHOP_ATTEMPTS) break;
    }
    if (!closing && !s.shop.isOpen) shut = true;
    // a message names no item: it is the shelf for each that came short, where the server had no other reason to give
    const why = messagesSince(s, cursor).filter(m => BUY_REFUSED.test(m.text));
    const ranOut = why.length > 0 && why.every(m => /run out of stock/i.test(m.text));
    return lines.map(l => ('id' in l ? buyResult(s, l, shut, ranOut) : l));
}

/**
 * Buys `amount` of a shop item (a shop item, or the shortest-named match of a name or pattern): buyAll of one order.
 * Success needs the full amount: a short fill (out of stock, out of coins, a full inventory) is `partial-fill`, or
 * `timeout` when none arrived; a shop that closes before the full amount arrived is `shop-not-open`, with what had.
 * What would cost an Iron Man account its status is `unstocked`, `overstocked`, `status-at-risk` or `status-in-doubt` (lib/shop-stock.ts),
 * a line with no stock on the shelf `out-of-stock` and a full inventory with no stack of the item
 * `no-inventory-space`, all before any send.
 */
export function* buy(ctx: ActionContext, target: ShopItem | string | RegExp, amount = 1): Op<BuyResult> {
    const [result] = yield* buyAll(ctx, [{ target, amount }]);
    return result!;
}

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
