// The bank counter: what of a bank is in view, opening it, closing it, and running a body between the two.
// Differences from upstream's openBank:
// - It does not walk to the booth or retry through a door (withDoorRetry): the client's own pathing covers the last
//   tiles, and a task walks first when it must. It clicks through no dialog but the Shantay chest's message box (no
//   upstream support: its name is not "bank chest" and its option is Open), as a booth's Bank option opens the
//   interface directly: another dialog there is a level-up, which the dialog guard clears.
// - "Open" means the bank state (bank.isOpen: the component link that gates item sends and fills bank.items), not any
//   open interface, so a leftover book is not "already open".
// closeBank takes its per-attempt wait as a parameter (upstream: a fixed 5s), so withBank's close on an abort fits the
// interpreter's cleanup cap.
import { shortestNameMatch } from '../../../sdk/action-quantity';
import type { BotAction, BotWorldState, NearbyLoc, NearbyNpc } from '../../../sdk/types';
import { type Op, wait } from '../../core/op';
import { TICK_MS } from '../../lib/util';
import type { ActionContext, Failure } from '../context';
import { CANT_REACH, messageCursor, messageSince } from '../messages';
import { type CloseModalResult, closeTwice, type ModalOps, type WithModalResult, withModal } from '../modal';
import { trySend, trySendTo } from '../send';

/** bot.openBank's 10s timeout, in ticks. */
export const OPEN_BANK_WAIT_TICKS = Math.ceil(10_000 / TICK_MS);

/** bot.closeBank's 5s wait for each close attempt, in ticks. */
export const CLOSE_BANK_WAIT_TICKS = Math.ceil(5000 / TICK_MS);

type OpenBankResult =
    | { ok: true; message: string }
    | Failure<'no-bank-found' | 'cant-reach' | 'send-failed' | 'timeout'>;

type CloseBankResult = CloseModalResult;

/** The Shantay Pass's bank: opened by `Open`, through a message box. */
const SHANTAY_CHEST = /^shantay chest$/i;

const isBankLoc = (name: string) => /bank booth|bank chest/i.test(name) || SHANTAY_CHEST.test(name);

/**
 * The nearest booth or chest that can open the bank: not a 'Closed bank booth' (Fishing Guild), which
 * matches the name and may publish options but no bank op, nor a Shantay chest with no route to it (seen over
 * the Shantay Pass gate from the south: the walk has to go round to it).
 */
function findUsableBooth(s: BotWorldState): NearbyLoc | null {
    const booths = s.nearbyLocs
        .filter(l => isBankLoc(l.name) && !/^closed/i.test(l.name) && l.optionsWithIndex.length > 0)
        .filter(l => !(SHANTAY_CHEST.test(l.name) && l.reachable === false))
        .sort((a, b) => Number(a.reachable === false) - Number(b.reachable === false) || a.distance - b.distance);
    return booths.find(l => boothOption(l)) ?? booths[0] ?? null;
}

/** The option that opens the bank, in upstream's order: Bank, Use-quickly, then any Use; the Shantay chest's is `Open`. */
const boothOption = (booth: NearbyLoc) =>
    booth.optionsWithIndex.find(o => /^bank$/i.test(o.text)) ??
    booth.optionsWithIndex.find(o => /use.quickly/i.test(o.text)) ??
    booth.optionsWithIndex.find(o => /use/i.test(o.text)) ??
    (SHANTAY_CHEST.test(booth.name) ? booth.optionsWithIndex.find(o => /^open$/i.test(o.text)) : undefined);

/**
 * Ticks the bot stands still after an open was sent before it is sent again: the server drops one that arrives while a
 * script still holds the player (the smithing just done), and a banker out of reach ends the walk with no answer.
 */
const OPEN_STILL_TICKS = 4;

/** Whether the bot has stood on one tile for `n` ticks, asked once a state. */
function stillFor(n: number): (s: BotWorldState) => boolean {
    let tile = '';
    let since = 0;
    return s => {
        const now = `${s.player?.worldX},${s.player?.worldZ}`;
        if (now !== tile) {
            tile = now;
            since = s.tick;
        }
        return s.tick - since >= n;
    };
}

/** What openBank can use: the booth or chest and the banker in view, each with its option that opens the bank. */
function bankTargets(s: BotWorldState) {
    const booth = findUsableBooth(s);
    const banker: NearbyNpc | null = shortestNameMatch(s.nearbyNpcs, /banker/i);
    return {
        booth,
        boothOp: booth && boothOption(booth),
        banker,
        bankerOp: banker?.optionsWithIndex.find(o => /^bank$/i.test(o.text)),
    };
}

/**
 * A booth, chest or banker is in view that openBank would use, with a route to it: one seen from a house whose doors
 * are shut answers "I can't reach that!" to every click, where a walk opens the doors.
 */
export function bankInView(s: BotWorldState): boolean {
    const t = bankTargets(s);
    return (!!t.boothOp && t.booth?.reachable !== false) || (!!t.bankerOp && t.banker?.reachable !== false);
}

/** One of them is within `tiles`: opening the bank is no walk. */
export function bankBeside(s: BotWorldState, tiles: number): boolean {
    const { booth, boothOp, banker, bankerOp } = bankTargets(s);
    const near = (t: { distance: number; reachable?: boolean }) => t.distance <= tiles && t.reachable !== false;
    return (!!boothOp && !!booth && near(booth)) || (!!bankerOp && !!banker && near(banker));
}

/** A bank is in view, and none of it has a route. */
export function bankShutOff(s: BotWorldState): boolean {
    const t = bankTargets(s);
    return (!!t.boothOp || !!t.bankerOp) && !bankInView(s);
}

/**
 * Opens the bank by its booth (preferred: stationary) or a banker, and waits for the bank to open.
 * `no-bank-found` is no booth or banker in view with a usable option (bank booths only publish within
 * a few tiles: walk to the bank first); `cant-reach` the client finding no route or the server's "I
 * can't reach that!". Already open is success without sending anything. An open that comes to nothing with the bot
 * standing still (OPEN_STILL_TICKS) is sent again, by what is then in view, all within OPEN_BANK_WAIT_TICKS.
 */
export function* openBank(ctx: ActionContext): Op<OpenBankResult> {
    const start = ctx.state();
    if (start.bank.isOpen) return { ok: true, message: 'Bank already open' };
    const deadline = start.tick + OPEN_BANK_WAIT_TICKS;
    while (true) {
        const r = yield* sendOpen(ctx, deadline);
        if (r !== 'stalled') return r;
    }
}

/** One send of openBank; `stalled` when the bot then stood still with nothing opening, and `deadline` is yet to come. */
function* sendOpen(ctx: ActionContext, deadline: number): Op<OpenBankResult | 'stalled'> {
    const before = ctx.state();
    const { booth, boothOp, banker, bankerOp } = bankTargets(before);
    /** A banker the bot can get to goes before a booth it cannot. */
    const byBanker = booth?.reachable === false && !!bankerOp && banker?.reachable !== false;
    const cursor = messageCursor(before);

    let action: BotAction;
    /** The Shantay chest, when it is what is operated, says a message box before the bank. */
    let messageBox = false;
    if (booth && boothOp && !byBanker) {
        messageBox = SHANTAY_CHEST.test(booth.name);
        action = {
            type: 'interactLoc',
            x: booth.x,
            z: booth.z,
            locId: booth.id,
            optionIndex: boothOp.opIndex,
            reason: `${boothOp.text} ${booth.name}`,
        };
    } else if (banker && bankerOp) {
        action = {
            type: 'interactNpc',
            npcIndex: banker.index,
            optionIndex: bankerOp.opIndex,
            reason: `${bankerOp.text} ${banker.name}`,
        };
    } else {
        return { ok: false, reason: 'no-bank-found', message: 'No banker NPC or bank booth found nearby' };
    }
    const sent = yield* trySendTo(action);
    if (!sent.ok) return sent;

    const cantReach = (s: BotWorldState) => messageSince(s, cursor, CANT_REACH) !== null;
    const stood = stillFor(OPEN_STILL_TICKS);
    const answered = (s: BotWorldState) => s.bank.isOpen || cantReach(s) || (messageBox && s.dialog.isOpen);
    let w = yield* wait('bank open', s => answered(s) || stood(s), Math.max(1, deadline - before.tick));
    if (!answered(w.state) && w.state.tick < deadline) return 'stalled';
    if (messageBox && !w.state.bank.isOpen && w.state.dialog.isOpen) {
        const clicked = yield* trySend({
            type: 'clickDialogOption',
            optionIndex: 0,
            reason: 'continue the chest message',
        });
        if (!clicked.ok) return clicked;
        w = yield* wait('bank open', s => s.bank.isOpen || cantReach(s), OPEN_BANK_WAIT_TICKS);
    }
    // The interface may have opened on a retry even after a can't-reach message, so it is checked first.
    if (w.state.bank.isOpen)
        return { ok: true, message: `Bank opened (interfaceId: ${w.state.interface.interfaceId})` };
    if (cantReach(w.state)) return { ok: false, reason: 'cant-reach', message: "Can't reach bank" };
    return { ok: false, reason: 'timeout', message: 'Timeout waiting for bank interface to open' };
}

/** bank.isOpen can read true for a frame after interface.isOpen drops, so both must be clear. */
export const bankClosed = (s: BotWorldState) => !s.interface.isOpen && !s.bank.isOpen;

const stillOpen = (s: BotWorldState) =>
    `Bank close timeout - interface.isOpen=${s.interface.isOpen}, bank.isOpen=${s.bank.isOpen}`;
const closeAction = (reason: string): BotAction => ({ type: 'closeModal', reason });

/** Closes the bank (closeTwice: at most `waitTicks + 1` ticks). */
export function* closeBank(ctx: ActionContext, waitTicks = CLOSE_BANK_WAIT_TICKS): Op<CloseBankResult> {
    return yield* closeTwice(
        ctx,
        { what: 'bank', named: 'Bank', isClosed: bankClosed, action: closeAction, stillOpen },
        waitTicks,
    );
}

type WithBankResult<T> = WithModalResult<T, Extract<OpenBankResult, { ok: false }>>;

/** The bank as withModal opens and closes it. */
const bankModal = (ctx: ActionContext): ModalOps<Extract<OpenBankResult, { ok: false }>> => ({
    name: 'bank',
    open: () => openBank(ctx),
    close: waitTicks => closeBank(ctx, waitTicks),
    isOpen: s => s.bank.isOpen,
    isClosed: bankClosed,
    closeAction,
});

/**
 * Runs `body` with the bank open and closes it afterwards, however `body` ends (withModal: an abort
 * closes the bank before the guard's work runs, as an open bank hides the inventory the low-HP guard
 * would eat from). `closed` is the normal path's closeBank result; a failed open is returned as is.
 */
export function* withBank<T>(ctx: ActionContext, body: Op<T>): Op<WithBankResult<T>> {
    return yield* withModal(ctx, bankModal(ctx), body);
}
