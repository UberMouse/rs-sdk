// Not ported: sdk/actions.ts has no dialog-purchase method; closest upstream is talkTo @ 3b2be2bc2.
//
// Buys kebabs from the Kebab seller, one a game tick. A purchase is a conversation (Talk-to, the seller's line, a
// two-way choice, "Yes please.", then 1 coin for 1 kebab: content areas/area_alkharid/scripts/kebab_seller.rs2), but
// the engine resumes the script inside each click packet's handler, so the whole conversation that is waiting on the
// seller's line can be answered in one tick: continue, the "Yes please." button, continue (`ahead`: the client still
// shows the first page), then the next Talk-to, whose script starts in that same tick's player turn and shows the
// seller's line with the kebab. Four of the five player packets the server reads a tick. The Talk-to itself cannot
// be answered in its own tick: its script has not started when the packets are read.
//
// One purchase is in flight at a time, the inventory confirms it, and no click is sent that the pack or the purse
// cannot take (a kebab into a full pack drops on the floor, the coin already taken).
import type { BotAction, BotWorldState, DialogState, NearbyNpc } from '../../sdk/types';
import { log, type Op, send, sendAll, wait } from '../core/op';
import { countItems, INVENTORY_SLOTS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { cleanText, pageOf } from './dialog';
import { CANT_REACH, messageCursor, messageSince } from './messages';
import { TALK_OPEN_TICKS, TALK_OPTION } from './talk';

export const KEBAB = /^kebab$/i;
export const COINS = /^coins$/i;
export const SELLER = /^kebab seller$/i;
/** `multi2:com_2`, "Yes please." (content/pack/interface.pack); learnt from the choice itself if it is another. */
export const YES_COMPONENT = 2462;
/** Ticks a purchase's clicks get to show their kebab before they count as lost: all are read within two. */
export const CONFIRM_TICKS = 5;
/** Ticks the bot stands where it is, unanswered, before it sends the Talk-to again. */
export const STILL_TICKS = 3;
/** Ticks one click gets to show the next page when a purchase is made a page at a time. */
export const PAGE_TICKS = 5;
/** Tries in a row that bought nothing before the op gives up. */
export const MISS_LIMIT = 4;
/** The worst case of one try, in ticks: a Talk-to that walks, then four pages read one at a time. */
const TRY_TICKS = TALK_OPEN_TICKS + 4 * (PAGE_TICKS + 1);
/** The worst case without a kebab bought, in ticks. */
export const BUY_SILENT_TICKS = MISS_LIMIT * TRY_TICKS;

/** What one run has learnt, kept by the caller so the next call does not relearn it. */
export interface KebabMemory {
    /** The component of "Yes please.". */
    yesComponent: number;
    /** The client refused a continue ahead of its page (an older lite runner): buy a page at a time. */
    noAhead: boolean;
}

export const kebabMemory = (): KebabMemory => ({ yesComponent: YES_COMPONENT, noAhead: false });

export type BuyKebabsResult =
    | { ok: true; bought: number }
    | Failure<'no-coins' | 'no-room' | 'cant-reach' | 'no-seller' | 'no-sale'>;

/** How many kebabs the pack and the purse can take now: the last coin frees its slot. */
export function kebabRoom(s: BotWorldState): number {
    const coins = countItems(s, COINS);
    const free = INVENTORY_SLOTS - s.inventory.length;
    if (coins === 0) return 0;
    return coins <= free + 1 ? coins : free;
}

/** The page's words: the client publishes a page's lines as component texts. */
const words = (d: DialogState) =>
    cleanText([d.text ?? '', ...(d.allComponents ?? []).map(c => c.text)].join(' '))
        .replace(/\s+/g, ' ')
        .trim();
const isOffer = (d: DialogState) => d.isOpen && d.options.length <= 1 && /nice kebab/i.test(words(d));
const yesOption = (d: DialogState) =>
    d.options.length > 1 ? d.options.find(o => /^yes please/i.test(cleanText(o.text))) : undefined;

const proceed = (ahead: boolean): BotAction => ({
    type: 'clickDialogOption',
    optionIndex: 0,
    ahead,
    reason: ahead ? 'kebab: continue ahead' : 'kebab: continue',
});

/**
 * Buys up to `want` kebabs from the seller with NPC index `seller`, which the client must be able to reach
 * (approach it first). `ok` once `want` are in the pack or no more fit or can be paid for. `no-coins` and `no-room`
 * are a call that could buy none.
 */
export function* buyKebabs(ctx: ActionContext, seller: number, want: number, memory: KebabMemory): Op<BuyKebabsResult> {
    const held = () => countItems(ctx.state(), KEBAB);
    const start = held();
    if (kebabRoom(ctx.state()) === 0) {
        const broke = countItems(ctx.state(), COINS) === 0;
        return broke
            ? { ok: false, reason: 'no-coins', message: 'no coins for a kebab' }
            : { ok: false, reason: 'no-room', message: 'no room for a kebab' };
    }
    let misses = 0;
    /** The last try lost its clicks: make the next purchase a page at a time, which reads what is really there. */
    let careful = false;
    const find = (): NearbyNpc | undefined => ctx.state().nearbyNpcs.find(n => n.index === seller);
    const talkAction = (npc: NearbyNpc): BotAction | undefined => {
        const option = npc.optionsWithIndex.find(o => TALK_OPTION.test(o.text));
        return option && { type: 'interactNpc', npcIndex: seller, optionIndex: option.opIndex, reason: `kebab: talk` };
    };

    for (;;) {
        const s = ctx.state();
        const left = Math.min(want - (held() - start), kebabRoom(s));
        if (left <= 0) return { ok: true, bought: held() - start };
        if (misses >= MISS_LIMIT)
            return {
                ok: false,
                reason: 'no-sale',
                message: `${MISS_LIMIT} tries in a row bought no kebab; the dialog shows "${words(s.dialog)}"`,
            };
        if (!isOffer(s.dialog)) {
            const npc = find();
            const talk = npc && talkAction(npc);
            if (!talk) return { ok: false, reason: 'no-seller', message: 'the Kebab seller left view' };
            const offered = yield* talkTo(ctx, find, talkAction);
            if (offered === 'cant-reach')
                return { ok: false, reason: 'cant-reach', message: 'Cannot reach the Kebab seller' };
            if (offered === 'silent') {
                misses++;
                continue;
            }
        }

        const before = held();
        if (careful || memory.noAhead) {
            yield* buySlowly(ctx, memory);
            careful = false;
        } else {
            const npc = find();
            const talk = npc && left > 1 ? talkAction(npc) : undefined;
            const clicks: BotAction[] = [
                proceed(true),
                { type: 'clickComponent', componentId: memory.yesComponent, reason: 'kebab: yes please' },
                proceed(true),
                ...(talk ? [talk] : []),
            ];
            const sent = yield* sendAll(clicks);
            // Only a continue ahead refused after one was taken says the client is old; anything else is a miss.
            if (sent[0]!.success && sent[2] && !sent[2].success) {
                memory.noAhead = true;
                yield* log(`kebab: the client sends no continue ahead (${sent[2].message}); a page at a time now`);
                continue;
            }
            const got = yield* wait('kebab bought', st => countItems(st, KEBAB) > before, CONFIRM_TICKS);
            if (got.kind === 'timeout') careful = true;
            // The talk sent with the clicks shows the seller's line with the kebab, or once the walk to him ends.
            else if (talk) yield* wait('the next offer', st => isOffer(st.dialog), PAGE_TICKS);
        }
        if (held() > before) misses = 0;
        else misses++;
    }
}

/**
 * Talks to the seller until his offer shows. The client routes to where he stands as the Talk-to is sent, and the
 * server does not path after him, so a bot that has stopped short of one who stepped away sends it again.
 */
function* talkTo(
    ctx: ActionContext,
    find: () => NearbyNpc | undefined,
    talkAction: (npc: NearbyNpc) => BotAction | undefined,
): Op<'offered' | 'cant-reach' | 'silent'> {
    const from = ctx.state().tick;
    const cursor = messageCursor(ctx.state());
    while (ctx.state().tick - from < TALK_OPEN_TICKS) {
        const npc = find();
        const talk = npc && talkAction(npc);
        if (!talk) return 'silent';
        const sent = yield* send(talk);
        if (!sent.success && sent.reason === 'cant_reach') return 'cant-reach';
        let at = '';
        let movedAt = ctx.state().tick;
        // Not actions/talk startTalk: a page left over from a purchase cut short is open already, and this replaces it.
        const w = yield* wait(
            'the offer',
            s => {
                if (isOffer(s.dialog) || !!messageSince(s, cursor, CANT_REACH)) return true;
                const here = `${s.player?.worldX},${s.player?.worldZ}`;
                if (here !== at) {
                    at = here;
                    movedAt = s.tick;
                }
                return s.tick - movedAt >= STILL_TICKS;
            },
            TALK_OPEN_TICKS,
        );
        if (isOffer(w.state.dialog)) return 'offered';
        if (messageSince(w.state, cursor, CANT_REACH)) return 'cant-reach';
    }
    return 'silent';
}

/** One click and the page it leads to. */
function* pageClick(ctx: ActionContext, action: BotAction): Op<void> {
    const page = pageOf(ctx.state().dialog);
    const kebabs = countItems(ctx.state(), KEBAB);
    yield* send(action);
    yield* wait(
        'kebab page',
        s => !s.dialog.isOpen || pageOf(s.dialog) !== page || countItems(s, KEBAB) > kebabs,
        PAGE_TICKS,
    );
}

/** From the seller's line, one page at a time, to the kebab; it learns the component of "Yes please." on the way. */
function* buySlowly(ctx: ActionContext, memory: KebabMemory): Op<void> {
    const before = countItems(ctx.state(), KEBAB);
    // The seller's line, the choice, the player's line.
    for (let pages = 0; pages < 3; pages++) {
        const d = ctx.state().dialog;
        if (!d.isOpen || countItems(ctx.state(), KEBAB) > before) return;
        const yes = yesOption(d);
        // A choice without "Yes please." is not this conversation's.
        if (!yes && d.options.length > 1) return;
        if (yes?.componentId !== undefined) memory.yesComponent = yes.componentId;
        yield* pageClick(
            ctx,
            yes ? { type: 'clickDialogOption', optionIndex: yes.index, reason: 'kebab: yes please' } : proceed(false),
        );
    }
}
