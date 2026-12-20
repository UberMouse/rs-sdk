// Not ported: sdk/actions.ts has no gate method; closest upstream is openDoor (bot.openDoor) @ 4c2069cc0.
// Passes the Al Kharid toll gate (two gate locs at (3268, 3227) and (3268, 3228), border_gate.rs2): one
// Open click starts the border guard's dialog ("Can I come through this gate?", "You must pay a toll of 10
// gold coins to pass." as "continue" pages), then a three-way choice: "No thank you, I'll walk around." / "Who
// does my money go to?" / "Yes, ok." The last takes 10 coins and the script teleports the bot to the other
// side of the gate (west side x 3267, east side x 3268). A player who has finished Prince Ali Rescue gets "You
// may pass for free" and no choice. This op clicks the "continue" pages itself until the choice shows, then
// "Yes, ok." (the dialog guard would do the pages, but a task that allows `dialog`, such as talk, runs with
// it off, and the walk inside it gave up at the first page). It first clears a stale page an earlier
// conversation left open, which would swallow the Open click; that clear is outside the tick budget, bounded
// by dismiss's own limits. It is the dialog it opens on purpose, as passGate answers Femi, and the same in
// both directions: the side comes from where the bot stands. With under TOLL_FEE coins it refuses
// (`no-coins`) before sending anything, so the guard never meets the choice: a walk routes around instead
// (a Prince Ali Rescue finisher with no coins is routed around too; the quest is not read).
import type { BotWorldState } from '../../sdk/types';
import { type Op, send, wait } from '../core/op';
import { countItems, TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { cleanText, dismiss, isSkillMenu, pageOf } from './dismiss';
import { interactLoc } from './interact';
import { CANT_REACH, messageCursor, messageSince } from './messages';

/** The toll in coins. */
export const TOLL_FEE = 10;
/** The two gate locs, west edge of the tile column x 3268. */
export const TOLL_GATE_LOCS: readonly { x: number; z: number }[] = [
    { x: 3268, z: 3227 },
    { x: 3268, z: 3228 },
];
/** The bot is east of the gate at this x or more, west of it below. */
export const TOLL_EAST_X = 3268;
/** The plane the gate is on. */
export const TOLL_LEVEL = 0;
/** The tile column x is east of the gate. */
export const isEastOfToll = (x: number) => x >= TOLL_EAST_X;
/** Open clicks before the gate is given up on. */
export const TOLL_ATTEMPTS = 2;
/** Ticks from the Open click to the choice (the walk to the gate and the pages before it). */
export const TOLL_DIALOG_TICKS = Math.ceil(12_000 / TICK_MS);
/** Ticks after "Yes, ok." for the rest of the chat and the teleport. */
export const TOLL_SETTLE_TICKS = Math.ceil(8000 / TICK_MS);
/** The worst case of one Open attempt, in ticks. */
export const TOLL_ATTEMPT_TICKS = 1 + TOLL_DIALOG_TICKS + 1 + TOLL_SETTLE_TICKS;
/** The worst case of a whole pass, in ticks. A walk reserves this when it may pay. */
export const TOLL_MAX_TICKS = TOLL_ATTEMPTS * TOLL_ATTEMPT_TICKS;
const OPEN = /^open$/i;
const YES = /yes/i;

export type TollResult =
    | { ok: true }
    | Failure<'no-coins' | 'no-loc' | 'send-failed' | 'cant-reach' | 'no-dialog' | 'timeout'>;

/** The loc is one of the toll gate's two. */
export const isTollGate = (l: { x: number; z: number }) => TOLL_GATE_LOCS.some(g => g.x === l.x && g.z === l.z);
const coinsOf = (s: BotWorldState) => countItems(s, /^coins$/i);
/** The bot has the toll. */
export const canPayToll = (s: BotWorldState) => coinsOf(s) >= TOLL_FEE;

/** A page with at most one option ("Click here to continue"), not a choice or a skill menu. */
const continuePage = (s: BotWorldState) => s.dialog.isOpen && s.dialog.options.length <= 1 && !isSkillMenu(s.dialog);

const choice = (s: BotWorldState) =>
    s.dialog.isOpen ? s.dialog.options.find(o => YES.test(cleanText(o.text))) : undefined;

/**
 * Pays the toll and passes the gate from the side the bot stands on. The bot should be next to the gate
 * (walkTo there first; the click walks the last tiles). `ok` once it stands on the other side; a bot that
 * already is does nothing. `opts.maxTicks` caps every wait to what the caller has left.
 */
export function* payToll(ctx: ActionContext, opts: { maxTicks?: number } = {}): Op<TollResult> {
    const first = ctx.state();
    const p = first.player;
    if (!p) return { ok: false, reason: 'no-loc', message: 'No player state' };
    const fromWest = !isEastOfToll(p.worldX);
    const crossed = (s: BotWorldState) => !!s.player && isEastOfToll(s.player.worldX) === fromWest;
    if (!canPayToll(first))
        return { ok: false, reason: 'no-coins', message: `The Al Kharid toll gate costs ${TOLL_FEE} coins` };

    const cursor = messageCursor(first);
    const refused = (s: BotWorldState) => !!messageSince(s, cursor, CANT_REACH);
    const startCoins = coinsOf(first);
    const budget = (n: number) => Math.min(n, opts.maxTicks ?? n);
    for (let attempt = 0; attempt < TOLL_ATTEMPTS; attempt++) {
        const s = ctx.state();
        if (crossed(s)) return { ok: true };
        // An earlier attempt took the toll but the bot is not through yet: another Open click would pay nothing, or too little.
        if (attempt > 0 && coinsOf(s) <= startCoins - TOLL_FEE)
            return { ok: false, reason: 'timeout', message: 'paid the toll but not through the gate' };
        const gate = s.nearbyLocs
            .filter(l => isTollGate(l) && l.optionsWithIndex.some(o => OPEN.test(o.text)))
            .toSorted((a, b) => a.distance - b.distance)
            .at(0);
        if (!gate)
            return {
                ok: false,
                reason: 'no-loc',
                message: `No openable toll gate at (${TOLL_GATE_LOCS[0]!.x}, ${TOLL_GATE_LOCS[0]!.z}) in sight`,
            };
        // A stale page is cleared first: an open dialog swallows the Open click. A choice already open is answered as is.
        if (continuePage(s)) {
            const cleared = yield* dismiss(ctx, { modals: false });
            if (!cleared.ok && cleared.reason !== 'choice')
                return { ok: false, reason: 'no-dialog', message: cleared.message };
        }
        if (!choice(ctx.state())) {
            const sent = yield* interactLoc(gate, OPEN);
            if (!sent.ok) return { ok: false, reason: 'send-failed', message: sent.message };
        }
        // The pages before the choice are clicked through here, within one budget for the whole dialog.
        const deadline = ctx.state().tick + budget(TOLL_DIALOG_TICKS);
        const settled = (t: BotWorldState) => crossed(t) || refused(t) || !!choice(t);
        let w = yield* wait(
            'al kharid toll gate',
            t => settled(t) || continuePage(t),
            Math.max(1, deadline - ctx.state().tick),
        );
        while (!settled(w.state) && continuePage(w.state) && w.state.tick < deadline) {
            const option = w.state.dialog.options[0]?.index ?? 0;
            const next = yield* send({ type: 'clickDialogOption', optionIndex: option, reason: 'toll gate page' });
            if (!next.success) return { ok: false, reason: 'send-failed', message: next.message };
            const page = pageOf(w.state.dialog);
            w = yield* wait(
                'al kharid toll gate page',
                t => settled(t) || !t.dialog.isOpen || pageOf(t.dialog) !== page,
                Math.max(1, deadline - w.state.tick),
            );
            if (w.kind === 'timeout') break;
        }
        if (crossed(w.state)) return { ok: true };
        if (refused(w.state))
            return { ok: false, reason: 'cant-reach', message: 'Cannot reach the Al Kharid toll gate' };
        const yes = choice(w.state);
        if (!yes) {
            if (w.state.dialog.isOpen)
                return {
                    ok: false,
                    reason: 'no-dialog',
                    message: 'A dialog is open at the toll gate with no "Yes" choice',
                };
            continue;
        }
        const click = yield* send({ type: 'clickDialogOption', optionIndex: yes.index, reason: 'pay the toll' });
        if (!click.success) return { ok: false, reason: 'send-failed', message: click.message };
        const done = yield* wait('toll gate dialog end', t => crossed(t), budget(TOLL_SETTLE_TICKS));
        if (crossed(done.state)) return { ok: true };
    }
    return {
        ok: false,
        reason: 'timeout',
        message: `The toll gate did not let the bot through after ${TOLL_ATTEMPTS} tries`,
    };
}
