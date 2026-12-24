// Buying from the open shop: the packets of any number of items go together, at most BATCH_PACKETS a send (the server
// reads five a tick), each send is confirmed from the inventory, only what is missing is sent again, and the shop can be
// closed with the last send. No send may ask for more than an Iron Man account can lose (buyPackets, lib/shop-ledger.ts).
import {
    classifyQuantity,
    MAX_SHOP_ACTION_PACKETS,
    MAX_SHOP_ACTION_QUANTITY,
    nextShopStep,
    validateActionQuantity,
} from '../../../sdk/action-quantity';
import type { BotAction, BotWorldState, InventoryItem, NearbyNpc, ShopItem } from '../../../sdk/types';
import type { Op } from '../../core/op';
import { BATCH_PACKETS, log, PACKETS_A_TICK, sendAll, wait } from '../../core/op';
import {
    buyingUnanswered,
    dearMayGo,
    heldBack,
    leftInLife,
    lifeSettled,
    mayRisk,
    stopBuying,
    strayMayLand,
} from '../../lib/shop-ledger';
import { type BuyRefusal, buyRefusal, defaultStock, isDear, mostSaved, orderAdvantage } from '../../lib/shop-stock';
import { stateLag } from '../../lib/state-lag';
import { countItemId, INVENTORY_SLOTS } from '../../lib/util';
import { confirmBatch } from '../confirm';
import type { ActionContext, Failure } from '../context';
import { messageCursor, messageSince, systemOnly } from '../messages';
import { openShop, shopClosed } from './counter';
import {
    SHOP_PACKET_WAIT_TICKS,
    SHOP_DEADLINE_TICKS,
    type TradeFailure,
    targetLabel,
    SHOP_NOT_OPEN,
    resolveShopItem,
    type Order,
} from './order';
import { waitOutSurplus } from './surplus';

export type BuyResult =
    | { ok: true; amountBought: number; item: InventoryItem | undefined; message: string }
    | (Failure<TradeFailure | 'out-of-stock' | 'no-inventory-space' | BuyRefusal['reason']> & {
          amountBought: number;
      });

/** Sends in a row that bought nothing before the purchase is given up: the first, and one more. */
export const SHOP_ATTEMPTS = 2;

/** shop.rs2 buy_item: why less was bought than asked. Sending it again would get the same answer. */
const BUY_REFUSED = /enough coins|run out of stock|enough inventory space/i;

interface BuyOptions {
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
function buyResult(s: BotWorldState, b: Buying, shut: boolean): BuyResult {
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
    if (quantity.partial) return { ok: false, reason: 'partial-fill', amountBought, message: short };
    if (b.refusedSend !== null) return { ok: false, reason: 'send-failed', amountBought, message: b.refusedSend };
    const why = `Failed to buy ${b.name} (no coins, out of stock, or full inventory?)`;
    return { ok: false, reason: 'timeout', amountBought, message: why };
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
    const refused = (st: BotWorldState) => messageSince(systemOnly(st), cursor, BUY_REFUSED) !== null;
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
    return lines.map(l => ('id' in l ? buyResult(s, l, shut) : l));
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
