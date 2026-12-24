// Not ported: sdk/actions.ts `trade` takes any partner and any offer; closest upstream is trade @ 4c2069cc0.
// The only door to another player. An Iron Man may trade the partner items of lib/partner.ts and nothing else: one other
// item on either side ends both accounts' status, silently and for good (server/engine/src/engine/script/handlers/InvOps.ts
// BOTH_MOVEINV, as the second screen is accepted by both). So the trade is opened with the one named account, both
// sides must hold exactly what was agreed before each of the two accepts, and anything else is declined.
//
// The second screen is what makes it safe: an offer can change until the first accepts are in, also in the tick ours
// travels, but no button changes one after that (interface_trade/scripts/trade.rs2). It is accepted only once it was
// read as agreed on two ticks. A trade opens for the bot only when it asks someone itself, so a stranger's request does nothing.
import type { BotWorldState, NearbyPlayer, TradeItem, TradeState } from '../../sdk/types';
import { log, type Op, ticks, wait } from '../core/op';
import { type Area, inArea } from '../lib/area';
import { type HandedOver, HANDED_OVER, heldOf, partnerItemId, sameAccount } from '../lib/partner';
import { INVENTORY_SLOTS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { CLEANUP_CLOSE_WAIT_TICKS, closeModalUntil } from './modal';
import { trySend } from './send';

/** "Trade with" among a player's options (the engine's OPPLAYER4). */
const TRADE_OPTION = 4;
/** tradeside:inv; option 1 offers one of the slot. */
const OFFER_INV = 3322;
/** trademain:accept and tradeconfirm:accept. */
const ACCEPT = { offer: 3420, confirm: 3546 } as const;

/**
 * Ticks until an unanswered request is sent again. A request that lands once the trade is open closes it, so the two
 * sides must not repeat in step: the account that comes first by name asks more often.
 */
export const REQUEST_TICKS = { first: 9, second: 14 } as const;
/** An accept is sent again when the screen shows none of ours after this long. */
const ACCEPT_AGAIN_TICKS = 5;
/** Ticks the second screen must read as agreed, one after the other, before it is accepted. */
export const CONFIRM_LOOKS = 2;
/** Ticks the second screen may read otherwise first: its items could come after it. */
const CONFIRM_GRACE = 3;
/** The longest one open trade takes before it is declined. */
export const TRADE_TICKS = 50;
/** Ticks for the pack to show the items after the screen closed. */
const LANDED_TICKS = 5;
const CLOSE_TICKS = 4;
/** How far out of the meeting place a trade may lead the bot: he may stand at its edge. */
const LEASH_TILES = 2;

export type Goods = readonly { item: HandedOver; count: number }[];
export interface HandOver {
    /** The partner account's name. */
    partner: string;
    give: Goods;
    get: Goods;
    /** Where the two meet: he is asked only while he stands here. */
    area: Area;
}

export type HandOverResult =
    | { ok: true; message: string }
    | Failure<
          | 'bad-deal'
          | 'not-held'
          | 'no-room'
          | 'no-partner'
          | 'no-answer'
          | 'strayed'
          | 'stranger'
          | 'wrong-offer'
          | 'declined'
          | 'timeout'
          | 'send-failed'
      >;
type Refusal = Extract<HandOverResult, { ok: false }>;
const no = (reason: Refusal['reason'], message: string): Refusal => ({ ok: false, reason, message });

const NO_TRADE: TradeState = {
    isOpen: false,
    screen: null,
    partner: null,
    myOffer: [],
    theirOffer: [],
    myAccepted: false,
    partnerAccepted: false,
};
const tradeOf = (s: BotWorldState): TradeState => s.trade ?? NO_TRADE;
const tradeClosed = (s: BotWorldState) => !tradeOf(s).isOpen;

/** The partner, if he is in view. */
export const partnerInView = (s: BotWorldState, partner: string): NearbyPlayer | undefined =>
    s.nearbyPlayers.find(p => sameAccount(p.name, partner));

export const goodsText = (goods: Goods): string =>
    goods.length ? goods.map(g => `${g.count} ${g.item}`).join(', ') : 'nothing';

/**
 * One side of the screen against what was agreed for it: `exact`, `short` of it with nothing else in it, or `wrong` with
 * one item, or one too many, that was not agreed. By obj id, so a bank note of an item is not the item.
 */
export function judge(side: readonly TradeItem[], agreed: Goods): 'exact' | 'short' | 'wrong' {
    const left = new Map(agreed.map(g => [partnerItemId(g.item), g.count]));
    for (const i of side) {
        const rest = (left.get(i.id) ?? 0) - i.count;
        if (i.count < 1 || rest < 0) return 'wrong';
        left.set(i.id, rest);
    }
    return [...left.values()].every(n => n === 0) ? 'exact' : 'short';
}

/** What is asked for could never be handed over: said before anyone is asked. */
function refusal(s: BotWorldState, { give, get }: HandOver): Refusal | null {
    const all = [...give, ...get];
    const known: readonly string[] = HANDED_OVER;
    const names = all.map(g => g.item);
    if (!all.length) return no('bad-deal', 'nothing to hand over');
    if (all.some(g => !known.includes(g.item) || !Number.isInteger(g.count) || g.count < 1))
        return no('bad-deal', `not only partner items: gives ${goodsText(give)}, gets ${goodsText(get)}`);
    if (new Set(names).size !== names.length) return no('bad-deal', `an item is named twice: ${names.join(', ')}`);
    const lacking = give.filter(g => heldOf(s, g.item) < g.count);
    if (lacking.length) return no('not-held', `not in the pack: ${goodsText(lacking)}`);
    const needed = get.reduce((n, g) => n + g.count, 0) - give.reduce((n, g) => n + g.count, 0);
    if (needed > INVENTORY_SLOTS - s.inventory.length) return no('no-room', `no room for ${goodsText(get)}`);
    return null;
}

const wrongPartner = (t: TradeState, partner: string) => t.partner !== null && !sameAccount(t.partner, partner);

/**
 * Asks the partner to trade until the screen is open, for at most `patience` ticks. Asking walks the bot to him and after
 * him: one who only passes by is not asked, and a bot led away stops.
 */
function* openTrade(ctx: ActionContext, { partner, area }: HandOver, patience: number): Op<Refusal | null> {
    const around = { ...area, radius: area.radius + LEASH_TILES };
    const end = ctx.state().tick + patience;
    const me = ctx.state().player?.name ?? '';
    const again = me.toLowerCase() < partner.toLowerCase() ? REQUEST_TICKS.first : REQUEST_TICKS.second;
    let seen = false;
    while (ctx.state().tick < end) {
        const { player } = ctx.state();
        if (player && !inArea(around, { x: player.worldX, z: player.worldZ }))
            return no('strayed', `led away from the meeting place, to (${player.worldX},${player.worldZ})`);
        const him = partnerInView(ctx.state(), partner);
        if (!him || !inArea(area, him)) {
            yield* ticks(1);
            continue;
        }
        seen = true;
        const sent = yield* trySend({
            type: 'interactPlayer',
            playerIndex: him.index,
            optionIndex: TRADE_OPTION,
            reason: `ask ${partner} to trade`,
        });
        if (!sent.ok) return sent;
        const w = yield* wait('trade open', s => !tradeClosed(s), Math.min(again, end - ctx.state().tick));
        if (w.kind === 'met') return null;
    }
    return seen
        ? no('no-answer', `${partner} did not trade within ${patience} ticks`)
        : no('no-partner', `${partner} did not come to the meeting place within ${patience} ticks`);
}

/** Puts `give` on the first screen, one of a slot at a time. */
function* offer(ctx: ActionContext, give: Goods): Op<Refusal | null> {
    for (const { item, count } of give) {
        const id = partnerItemId(item);
        const slots = ctx.state().inventory.filter(i => i.id === id);
        for (const { slot } of slots.slice(0, count)) {
            const sent = yield* trySend({
                type: 'clickComponentWithOption',
                componentId: OFFER_INV,
                optionIndex: 1,
                slot,
                reason: `offer ${item}`,
            });
            if (!sent.ok) return sent;
        }
    }
    return null;
}

/** The open trade, from the first screen to the items in the pack. */
function* carryOut(ctx: ActionContext, deal: HandOver, packed: BotWorldState): Op<HandOverResult> {
    const { partner, give, get } = deal;
    const start = ctx.state().tick;
    const named = yield* wait('trade partner named', s => tradeClosed(s) || tradeOf(s).partner !== null, 3);
    if (tradeClosed(named.state)) return no('declined', 'the trade closed as it opened');
    const opened = tradeOf(named.state);
    // Read before anything of ours is on the screen: the index asked may be another player's by now.
    if (opened.partner === null || wrongPartner(opened, partner))
        return no('stranger', `the trade opened with ${opened.partner ?? 'nobody named'}, not ${partner}`);
    if (opened.screen !== 'offer') return no('wrong-offer', 'the trade did not open on its first screen');
    const put = yield* offer(ctx, give);
    if (put) return put;

    let looks = 0;
    let confirmSince: number | null = null;
    let acceptedOffer = -Infinity;
    let acceptedConfirm = -Infinity;
    while (ctx.state().tick - start < TRADE_TICKS) {
        const s = ctx.state();
        const t = tradeOf(s);
        if (!t.isOpen) return yield* landed(ctx, deal, packed, acceptedConfirm > -Infinity);
        if (t.partner === null || wrongPartner(t, partner))
            return no('stranger', `the trade is with ${t.partner ?? 'nobody named'}, not ${partner}`);
        const mine = judge(t.myOffer, give);
        const theirs = judge(t.theirOffer, get);
        const agreed = mine === 'exact' && theirs === 'exact';
        const seen = () =>
            `${partner} offers ${t.theirOffer.map(i => `${i.count} ${i.name}`).join(', ') || 'nothing'} for ${t.myOffer.map(i => `${i.count} ${i.name}`).join(', ') || 'nothing'}`;
        if (t.screen === 'confirm') {
            confirmSince ??= s.tick;
            looks = agreed ? looks + 1 : 0;
            if (!agreed && s.tick - confirmSince >= CONFIRM_GRACE)
                return no('wrong-offer', `on the second screen ${seen()}`);
            if (looks >= CONFIRM_LOOKS && !t.myAccepted && s.tick - acceptedConfirm >= ACCEPT_AGAIN_TICKS) {
                acceptedConfirm = s.tick;
                const sent = yield* accept('confirm');
                if (!sent.ok) return sent;
            }
        } else {
            if (mine === 'wrong' || theirs === 'wrong') return no('wrong-offer', seen());
            if (agreed && !t.myAccepted && s.tick - acceptedOffer >= ACCEPT_AGAIN_TICKS) {
                acceptedOffer = s.tick;
                const sent = yield* accept('offer');
                if (!sent.ok) return sent;
            }
        }
        yield* ticks(1);
    }
    return no('timeout', `the trade with ${partner} was not made within ${TRADE_TICKS} ticks`);
}

const accept = (screen: keyof typeof ACCEPT) =>
    trySend({ type: 'clickComponent', componentId: ACCEPT[screen], reason: `accept trade (${screen})` });

/** Whether the pack has what the deal says, against the pack before it. */
const isLanded = (before: BotWorldState, now: BotWorldState, { give, get }: HandOver) =>
    give.every(g => heldOf(now, g.item) === heldOf(before, g.item) - g.count) &&
    get.every(g => heldOf(now, g.item) === heldOf(before, g.item) + g.count);

/** The screen is gone: the items are over, or on their way back. */
function* landed(ctx: ActionContext, deal: HandOver, packed: BotWorldState, accepted: boolean): Op<HandOverResult> {
    const done = {
        ok: true,
        message: `gave ${goodsText(deal.give)} to ${deal.partner}, got ${goodsText(deal.get)}`,
    } as const;
    if (!accepted) return no('declined', `${deal.partner} closed the trade`);
    const w = yield* wait('items handed over', s => isLanded(packed, s, deal), LANDED_TICKS);
    return w.kind === 'met' ? done : no('declined', `${deal.partner} closed the trade on its second screen`);
}

/**
 * Hands `give` to the partner account and takes `get` from it, in one trade. Waits up to `patience` ticks for him to come
 * to the meeting place and answer; every way out but a trade made leaves no screen open. Nothing is accepted unless both sides hold
 * exactly the goods named.
 */
export function* handOver(ctx: ActionContext, deal: HandOver, patience: number): Op<HandOverResult> {
    const refused = refusal(ctx.state(), deal);
    if (refused) return refused;
    try {
        // One left by a run that was killed: nothing of it was checked.
        if (!tradeClosed(ctx.state())) yield* decline(ctx, CLOSE_TICKS);
        const packed = ctx.state();
        const again = refusal(packed, deal);
        if (again) return again;
        const failed = yield* openTrade(ctx, deal, patience);
        if (failed) return failed;
        const made = yield* carryOut(ctx, deal, packed);
        if (!made.ok) yield* log(`hand-over: ${made.message}`, { reason: made.reason });
        return made;
    } finally {
        if (!tradeClosed(ctx.state())) yield* decline(ctx, CLEANUP_CLOSE_WAIT_TICKS);
    }
}

const decline = (ctx: ActionContext, waitTicks: number) => closeModalUntil(ctx, 'trade', tradeClosed, waitTicks);
