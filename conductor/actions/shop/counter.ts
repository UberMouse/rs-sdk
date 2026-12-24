// The shop counter: which keeper to trade with, opening the shop, closing it, and running a body between the two.
// withShop is withModal (modal.ts) over openShop and closeShop, so an abort closes the shop before the guard's
// work runs. closeShop takes its per-attempt wait as a parameter so that close fits the interpreter's cleanup cap.
import { shortestNameMatch } from '../../../sdk/action-quantity';
import type { BotWorldState, NearbyNpc } from '../../../sdk/types';
import type { Op } from '../../core/op';
import { ticks, wait } from '../../core/op';
import { TICK_MS } from '../../lib/util';
import type { ActionContext, Failure } from '../context';
import { CANT_REACH, messageCursor, messageSince } from '../messages';
import { type CloseModalResult, type ModalOps, type WithModalResult, withModal } from '../modal';
import { trySend, trySendTo } from '../send';

/** bot.openShop's 10s timeout, in ticks. */
export const OPEN_SHOP_WAIT_TICKS = Math.ceil(10_000 / TICK_MS);

/** bot.closeShop's 5s wait for each close attempt, in ticks. */
export const CLOSE_SHOP_WAIT_TICKS = Math.ceil(5000 / TICK_MS);

type OpenShopResult =
    | { ok: true; message: string }
    | Failure<'npc-not-found' | 'owner-robbed' | 'no-trade-option' | 'cant-reach' | 'send-failed' | 'timeout'>;

type CloseShopResult = CloseModalResult;

/** Why a robbed stall owner's shop stays shut (ActionContext.robbed). */
export const robbedText = (owner: string) => `${owner} remembers a theft from his stall and would call the guards`;

const offersTrade = (n: NearbyNpc) => n.optionsWithIndex.some(o => /trade/i.test(o.text));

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
    const sent = yield* trySendTo({
        type: 'interactNpc',
        npcIndex: npc.index,
        optionIndex: tradeOption.opIndex,
        reason: `${tradeOption.text} ${npc.name}`,
    });
    if (!sent.ok) return sent;

    const cantReach = (s: BotWorldState) => messageSince(s, cursor, CANT_REACH) !== null;
    const w = yield* wait('shop open', s => s.shop.isOpen || cantReach(s), OPEN_SHOP_WAIT_TICKS);
    // The shop may have opened on a retry even after a can't-reach message, so it is checked first.
    if (w.state.shop.isOpen) return { ok: true, message: `Opened shop: ${w.state.shop.title}` };
    if (cantReach(w.state)) return { ok: false, reason: 'cant-reach', message: `Cannot reach ${npc.name}` };
    return { ok: false, reason: 'timeout', message: 'Timed out waiting for shop to open' };
}

/** The shop flag and the interface flag drop on separate frames, so both must be clear. */
export const shopClosed = (s: BotWorldState) => !s.shop.isOpen && !s.interface.isOpen;

/**
 * Closes the shop, with a second try if the first shows no effect within `waitTicks`; already closed
 * is success. The second try gets one tick, so the whole close takes at most `waitTicks + 1` ticks.
 */
export function* closeShop(ctx: ActionContext, waitTicks = CLOSE_SHOP_WAIT_TICKS): Op<CloseShopResult> {
    if (shopClosed(ctx.state())) return { ok: true, message: 'Shop already closed' };
    const sent = yield* trySend({ type: 'closeShop', reason: 'close shop' });
    if (!sent.ok) return sent;
    const w = yield* wait('shop closed', shopClosed, waitTicks);
    if (w.kind === 'met') return { ok: true, message: 'Shop closed' };
    const again = yield* trySend({ type: 'closeShop', reason: 'close shop (second attempt)' });
    if (!again.ok) return again;
    const last = yield* ticks(1);
    if (shopClosed(last)) return { ok: true, message: 'Shop closed (second attempt)' };
    return {
        ok: false,
        reason: 'timeout',
        message: `Shop close timeout - shop.isOpen=${last.shop.isOpen}, interface.isOpen=${last.interface.isOpen}`,
    };
}

type WithShopResult<T> = WithModalResult<T, Extract<OpenShopResult, { ok: false }>>;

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
