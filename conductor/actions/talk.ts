// Ported from sdk/actions.ts talkTo and navigateDialog @ 3b2be2bc2
// `startTalk` waits a tick budget for the dialog, the server's "I can't reach that!" or the NPC leaving view,
// and takes any option (Talk-to, or another such as Trade).
// `converse` clicks through "click here to continue" pages on its own, matches each choice against the page
// that offers it (by its text, colour tags stripped), fails on a missing or unexpected option with the options
// shown, and is done only when the dialog has closed after the last choice. The dialog guard leaves a choice
// alone but clicks the continue pages, so a task running this op sets `allow: ['dialog']`.
// With `burst`, a continue page's click goes with more continues sent ahead of their pages, so a run of pages takes
// one tick. The engine runs a dialogue script inside each click packet and reads 5 of them a tick from one player
// (the rest wait for the next tick). A continue is refused while a choice is pending or while the script is not
// paused (ResumePauseButtonHandler.ts), so one sent too many does nothing, and no choice is ever sent ahead: each is
// read off its own page. No burst goes to a client that would lose the pages passed (`dialogPagesKept`), nor in a
// fight, where it would fill the tick's 5 packets ahead of an eat or a prayer.
import type { BotAction, BotWorldState, DialogState, NearbyNpc } from '../../sdk/types';
import { log, type Op, PACKETS_A_TICK, send, sendAll, wait } from '../core/op';
import { CLOSES_FOR_GOOD } from '../lib/dialog-closes';
import { inFight, isLevelUp } from '../lib/interrupts';
import { TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { cleanText, pageOf } from './dialog';
import { CANT_REACH, messageCursor, messageSince } from './messages';
import { trySendTo } from './send';

/** The option that starts a conversation. */
export const TALK_OPTION = /^talk-?to$/i;
/** bot.talkTo's 30 s safety net, shortened: the client walks the last tiles, so a dialog opens well inside this. */
export const TALK_OPEN_TICKS = Math.ceil(12_000 / TICK_MS);
/** Ticks one click gets to show another page or close the dialog (dismiss's 2 s). */
export const PAGE_WAIT_TICKS = Math.ceil(2000 / TICK_MS);
/**
 * Ticks a closed dialog gets to open again before the conversation counts as over. A script's pause
 * between two pages (an item given, a message box) can close the dialog for a tick or two. No such wait follows the
 * last answer to an NPC whose chat closes for good (lib/dialog-closes.ts).
 */
export const REOPEN_GRACE_TICKS = 4;
/**
 * The same with a choice still to answer, where the script has more to say and a wait too short fails the talk: Harold
 * drinks his ale for 4 ticks before his menu, and one late tick more ended the dice game. The longest such pause
 * of a quest NPC is 11 (Glough). A talk that goes as planned never waits this out, so its length costs nothing.
 */
export const CHOICE_REOPEN_TICKS = 12;
/** Ticks a dialog that publishes no option yet gets to show one before a bare click on option 0 (as dismiss). */
export const OPTION_APPEAR_TICKS = 2;
/** Clicks that sit on one unchanged page before the conversation counts as stuck. */
export const PAGE_STALL_LIMIT = 3;
/** Whether a conversation sends its continues ahead when its caller does not say, as no task does. */
export const BURST_DEFAULT: boolean = true;
const CONTINUE_OPTION = /continue/i;
/** A continue for the page the server has open once it has read the clicks before it; refused when there is none. */
const CONTINUE_AHEAD: BotAction = { type: 'clickDialogOption', optionIndex: 0, ahead: true, reason: 'continue ahead' };
/** Clicks one conversation may take; the longest quest conversation here is about 40 pages. */
export const MAX_CLICKS = 120;
/** The worst case of one click and its wait, in ticks. */
const CLICK_TICKS = 1 + PAGE_WAIT_TICKS;
/** The worst case of a whole conversation, in ticks, for a step that reserves it. */
export const CONVERSE_MAX_TICKS = MAX_CLICKS * CLICK_TICKS;

type StartTalkResult = { ok: true } | Failure<'no-option' | 'send-failed' | 'cant-reach' | 'target-gone' | 'timeout'>;

type ConverseResult =
    | { ok: true; answered: number }
    | Failure<'missing-option' | 'unexpected-choice' | 'closed-early' | 'send-failed' | 'stuck'>;

/** How far a conversation has got, kept by the caller so a cut-off step resumes the same dialog. */
export interface TalkProgress {
    /** Choices answered or passed over so far: where in the list the conversation is. */
    answered: number;
}

/** A choice to answer: always asked, or one the script may leave out (`maybe`), passed over when a later one is asked. */
export type Answer = RegExp | { maybe: RegExp };
const patternOf = (a: Answer): RegExp => (a instanceof RegExp ? a : a.maybe);

const optionTexts = (d: DialogState) => d.options.map(o => `"${cleanText(o.text)}"`).join(' | ') || '(none)';

/**
 * Sends `option` (default Talk-to) on `npc` and waits for its dialog. The bot should be near the NPC (walk
 * first); the client's pathing covers the last tiles. `ok` once a dialog is open, whatever page it shows.
 */
export function* startTalk(ctx: ActionContext, npc: NearbyNpc, option: RegExp = TALK_OPTION): Op<StartTalkResult> {
    const match = npc.optionsWithIndex.find(o => option.test(o.text));
    if (!match) return { ok: false, reason: 'no-option', message: `no ${option} option on ${npc.name}` };
    const cursor = messageCursor(ctx.state());
    const sent = yield* trySendTo({
        type: 'interactNpc',
        npcIndex: npc.index,
        optionIndex: match.opIndex,
        reason: `${match.text} ${npc.name}`,
    });
    if (!sent.ok) return sent;
    const visible = (s: BotWorldState) => s.nearbyNpcs.some(n => n.index === npc.index);
    const w = yield* wait(
        `talk to ${npc.name}`,
        s => s.dialog.isOpen || !!messageSince(s, cursor, CANT_REACH) || !visible(s),
        TALK_OPEN_TICKS,
    );
    if (w.state.dialog.isOpen) return { ok: true };
    if (messageSince(w.state, cursor, CANT_REACH))
        return { ok: false, reason: 'cant-reach', message: `Cannot reach ${npc.name}` };
    if (!visible(w.state)) return { ok: false, reason: 'target-gone', message: `${npc.name} left view` };
    return {
        ok: false,
        reason: 'timeout',
        message: `${npc.name} opened no dialog within ${TALK_OPEN_TICKS} ticks`,
    };
}

/**
 * Answers the open conversation: continue pages are clicked through, each choice is answered with the
 * next of `choices` that matches one of its options (tested on the text without colour tags). `ok` when
 * the dialog has closed (and stayed closed REOPEN_GRACE_TICKS) after every choice was answered; with `npc`, the
 * name of the NPC being talked to, at once when its chat is known to close for good. With choices left it gets
 * CHOICE_REOPEN_TICKS to open again. A `maybe` choice is passed over when the page offers what a choice after it asks
 * for; the page must still answer to one of them.
 * `missing-option` is a choice with no option matching the next pattern, `unexpected-choice` one
 * offered after the last was answered; both name the options. `closed-early` is the dialog closing with
 * choices left; `stuck` a page that did not move PAGE_STALL_LIMIT clicks in a row (or MAX_CLICKS in all).
 * `progress.answered` is the count of choices answered, updated at each click so a cancelled call can
 * be resumed on the dialog still open. With `burst` each click is followed in the same tick by continues up to
 * PACKETS_A_TICK in all (not on a level-up box, in a fight, or with a client that does not keep passed pages); the
 * pages passed that way are never seen.
 */
export function* converse(
    ctx: ActionContext,
    choices: readonly Answer[],
    progress: TalkProgress,
    burst = BURST_DEFAULT,
    npc?: string,
): Op<ConverseResult> {
    let s = ctx.state();
    let stalls = 0;
    let clicks = 0;
    // What a failed send said, for the reason should the conversation then not move.
    let refused = '';
    const said = () => (refused ? ` (a send failed: ${refused})` : '');
    while (true) {
        if (!s.dialog.isOpen) {
            const answered = progress.answered >= choices.length;
            // A `maybe` still to come may never be asked: the dialog closing for good is then the end as well.
            const optional = choices.slice(progress.answered).every(c => !(c instanceof RegExp));
            const over = answered && npc !== undefined && CLOSES_FOR_GOOD.has(npc);
            const grace = !answered ? CHOICE_REOPEN_TICKS : over ? 0 : REOPEN_GRACE_TICKS;
            const w = yield* wait('dialog open again', st => st.dialog.isOpen, grace);
            if (w.kind === 'timeout') {
                if (optional) return { ok: true, answered: progress.answered };
                return {
                    ok: false,
                    reason: 'closed-early',
                    message: `the dialog closed after ${progress.answered} of ${choices.length} choices (next: ${patternOf(choices[progress.answered]!)})`,
                };
            }
            s = w.state;
            continue;
        }
        if (clicks === MAX_CLICKS)
            return {
                ok: false,
                reason: 'stuck',
                message: `conversation still open after ${MAX_CLICKS} clicks${said()}`,
            };

        const d = s.dialog;
        let index: number;
        if (d.options.length > 1) {
            // The choices this page may answer to: the next one, and past each `maybe` the one after it.
            const left = choices.slice(progress.answered);
            const required = left.findIndex(c => c instanceof RegExp);
            const expected = (required < 0 ? left : left.slice(0, required + 1)).map(patternOf);
            if (expected.length === 0)
                return {
                    ok: false,
                    reason: 'unexpected-choice',
                    message: `a choice came after all ${choices.length} were answered: ${optionTexts(d)}`,
                };
            const offered = (p: RegExp) => d.options.find(o => p.test(cleanText(o.text)));
            const passed = expected.findIndex(p => offered(p));
            const option = passed < 0 ? undefined : offered(expected[passed]!);
            if (!option)
                return {
                    ok: false,
                    reason: 'missing-option',
                    message: `no option matching ${expected.join(' or ')} (choice ${progress.answered + 1} of ${choices.length}); the dialog offers ${optionTexts(d)}`,
                };
            index = option.index;
            for (const p of expected.slice(0, passed)) yield* log(`dialog: ${p} was not asked`);
            progress.answered += passed;
            yield* log(`dialog: choosing "${cleanText(option.text)}"`);
        } else {
            if (d.options.length === 0) {
                // Transitional: wait briefly for the page's option, then click 0 as dismiss does.
                const w = yield* wait(
                    'dialog option',
                    st => !st.dialog.isOpen || st.dialog.options.length > 0,
                    OPTION_APPEAR_TICKS,
                );
                if (w.kind === 'met') {
                    s = w.state;
                    continue;
                }
            }
            index = d.options[0]?.index ?? 0;
        }
        const chose = d.options.length > 1;
        const page = pageOf(d);
        const click: BotAction = {
            type: 'clickDialogOption',
            optionIndex: index,
            reason: chose ? 'dialog choice' : 'continue dialog',
        };
        const sendAhead =
            burst &&
            s.dialogPagesKept === true &&
            !inFight(s) &&
            !isLevelUp(s) &&
            (chose || d.options.some(o => CONTINUE_OPTION.test(o.text)));
        // A burst's own continue goes `ahead` too: the client latches a dialog whose click it has sent, and a continue
        // sent ahead can leave that latch on a page the script then sits on (a p_delay), where a plain click is refused.
        const leadAhead = sendAhead && !chose;
        const lead: BotAction = leadAhead ? { ...click, optionIndex: 0, ahead: true } : click;
        const sent = sendAhead
            ? (yield* sendAll([lead, ...Array.from({ length: PACKETS_A_TICK - 1 }, () => CONTINUE_AHEAD)]))[0]!
            : yield* send(click);
        // A continue sent ahead is mostly refused for want of an open chat: the burst before it reached further than
        // the state showed when this one was decided. The wait below sees what there is now.
        if (!sent.success) {
            if (!leadAhead) return { ok: false, reason: 'send-failed', message: sent.message };
            refused = sent.message;
        }
        clicks++;
        // Counted at once, before any wait: a cancel from here on finds the choice already made.
        if (chose) progress.answered++;
        const pageId = d.pageId;
        // A burst can come back round to a page that reads as this one did (a menu after its answer): the client's
        // page id, new with every page the server opens and latched until then, still tells them apart.
        const reopened = (now: DialogState) => sendAhead && !now.isWaiting && now.pageId !== pageId;
        const w = yield* wait(
            'dialog moved on',
            st => !st.dialog.isOpen || pageOf(st.dialog) !== page || reopened(st.dialog),
            PAGE_WAIT_TICKS,
        );
        if (w.kind === 'timeout') {
            // The same words twice in a row are a page of its own; only repeated stalls are stuck.
            if (chose || ++stalls >= PAGE_STALL_LIMIT)
                return {
                    ok: false,
                    reason: 'stuck',
                    message: `the dialog did not move on: ${optionTexts(w.state.dialog)}${said()}`,
                };
        } else {
            stalls = 0;
            refused = '';
        }
        s = w.state;
    }
}
