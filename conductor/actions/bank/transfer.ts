// The bank transfer: the packets of any number of moves together, at most BATCH_PACKETS a send (the server reads five a
// tick), each send confirmed from the inventory and only what is missing sent again. It can close the bank with the last
// send, or send a caller's walk click and equips there in the close's place (both shut the bank server-side); a resend
// after a walk walks back first (`walkBack`).
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { BATCH_PACKETS, log, type Op, send, sendAll, ticks, wait } from '../../core/op';
import type { Tile } from '../../lib/connectors';
import { TICK_MS } from '../../lib/util';
import { confirmBatch } from '../confirm';
import type { ActionContext, Failure } from '../context';
import { messageCursor, messageSince } from '../messages';
import { trySend } from '../send';
import { openBank, bankClosed } from './counter';
import {
    type Move,
    type TransferFailure,
    type MoveResult,
    type Pending,
    pendingOf,
    movedIn,
    landed,
    over,
    nextSend,
    moveResult,
    bankAfter,
} from './moves';

/** depositItem's and withdrawItem's 5s wait for the items to move, in ticks. */
export const BANK_TRANSFER_WAIT_TICKS = Math.ceil(5000 / TICK_MS);

/** A click shows after 1 tick here and often 2 on the public server. */
const LOST_SEND_TICKS = 3;

/** withdrawItem's 3s wait for the note/item toggle to register, in ticks. */
export const NOTE_TOGGLE_WAIT_TICKS = Math.ceil(3000 / TICK_MS);

/** bank_main:com_93 (withdraw as notes) and bank_main:com_94 (withdraw as items). */
export const NOTE_COMPONENT = 5386;

export const ITEM_COMPONENT = 5387;

/** Times a transfer sends a move's packets: the first, and once more if some of it is missing. */
export const TRANSFER_ATTEMPTS = 2;

/** bank.rs2 and bank_deposit.rs2: why a transfer moved less than asked. Sending it again would get the same answer. */
const REFUSED =
    /enough inventory space|carry all that|enough space in your bank|full stack of that item|banking this item|more urgent things|can't bank|members account/i;

export interface TransferOptions {
    /** Close the bank behind the last packet, in the same tick; the result is then confirmed with it shut. */
    close?: boolean;
    /**
     * With `close`: actions of which the first shuts the bank at once (a walk click, not a close), sent behind the
     * last packet in place of the close, so they land in the same tick. None, or every one refused by the client,
     * and the close is sent as usual. Asked again for each send that closes, with the state it goes on.
     */
    behind?: (s: BotWorldState) => BotAction[];
    /** Called after a send with those of `behind`'s actions that left the client, when any did. */
    sentBehind?: (actions: readonly BotAction[]) => void;
    /**
     * Walks back to `from`, where the transfer started, before a resend opens the bank again after a walk click went
     * out behind it: a booth is seen only from nearby and openBank does not walk. The caller's, as the walk op
     * imports this one.
     */
    walkBack?: (from: Tile) => Op<{ ok: boolean; message?: string }>;
    /** Withdraw as banknotes (the note/item toggle, which is sticky server-side, is synced first). */
    asNote?: boolean;
}

/** Switches the open bank's withdrawals between notes and items. */
function* setNoteMode(asNote: boolean): Op<{ ok: true; state: BotWorldState } | Failure<'send-failed' | 'timeout'>> {
    const kind = asNote ? 'note' : 'item';
    const sent = yield* trySend({
        type: 'clickComponent',
        componentId: asNote ? NOTE_COMPONENT : ITEM_COMPONENT,
        reason: `withdraw as ${kind}`,
    });
    if (!sent.ok) return sent;
    const w = yield* wait('bank note mode', s => s.bank.noteMode === asNote, NOTE_TOGGLE_WAIT_TICKS);
    if (w.kind === 'met') return { ok: true, state: w.state };
    return { ok: false, reason: 'timeout', message: `Bank ${kind} withdrawal toggle did not register` };
}

/**
 * Makes every move with the bank open, sending their packets together, at most BATCH_PACKETS at a time (the server
 * reads PACKETS_A_TICK a tick, in order, so deposits make room for the withdrawals behind them), and confirming each
 * send from the inventory. What is missing once every move has been sent is sent once more, unless the game said why
 * not. Amounts go as 10s, 5s, 1s and All (packetAmounts). Each move must name a different item: they are confirmed by
 * inventory count. The results are deposit's and withdraw's, in the order of `moves`. With `close` the bank is shut by a packet behind
 * the last move's, or by `behind`'s actions (and opened again for a resend).
 */
export function* transfer(ctx: ActionContext, moves: readonly Move[], opts: TransferOptions = {}): Op<MoveResult[]> {
    let s = ctx.state();
    const asNote = opts.asNote ?? false;
    const all = (failure: Failure<TransferFailure>): MoveResult[] =>
        moves.map(m => ({ ...failure, ...('deposit' in m ? { amountDeposited: 0 } : { amountWithdrawn: 0 }) }));
    if (!s.bank.isOpen) return all({ ok: false, reason: 'bank-not-open', message: 'Bank is not open' });

    if (moves.some(m => 'withdraw' in m) && s.bank.noteMode !== asNote) {
        const toggled = yield* setNoteMode(asNote);
        if (!toggled.ok) return all(toggled);
        s = toggled.state;
    }

    const listed = s.bank.items;
    const pending = moves.map(m => pendingOf(s, m, asNote));
    let stop = false;
    // What goes behind the last packet takes its place among the packets of a send.
    const limit = BATCH_PACKETS - ((opts.close && opts.behind?.(s).length) || 0);
    let sent = false;
    /** The moves sent that may still have packets on the way. */
    let unanswered: Pending[] = [];
    const me = s.player;
    const from = me ? { level: me.level, x: me.worldX, z: me.worldZ } : undefined;
    let walkedOff = false;
    try {
        for (let attempt = 0; attempt < TRANSFER_ATTEMPTS && !stop; attempt++) {
            // The moves this attempt has not sent yet. A send takes whole moves (none is over MIX_PACKET_LIMIT).
            let unsent = pending.filter(p => !landed(s, p, asNote));
            while (unsent.length > 0) {
                if (!s.bank.isOpen) {
                    // Shut behind the last send (or by someone else, when it is left open): only our own is opened again.
                    if (walkedOff && from && opts.walkBack) {
                        const back = yield* opts.walkBack(from);
                        if (!back.ok) yield* log(`walk back to the bank failed: ${back.message}`);
                        walkedOff = false;
                    }
                    const again = opts.close ? yield* openBank(ctx) : undefined;
                    if (!again?.ok) {
                        stop = true;
                        break;
                    }
                    s = ctx.state();
                }
                const { actions, owners, sending, later } = nextSend(s, unsent, asNote, limit);
                if (actions.length === 0) break;
                const closing = !!opts.close && later.length === 0;
                const close: BotAction = { type: 'closeModal', reason: 'close bank' };
                const behind = closing ? (opts.behind?.(s) ?? []) : [];
                const tail = behind.length > 0 || !closing ? behind : [close];
                const cursor = messageCursor(s);
                const refused = (st: BotWorldState) => messageSince(st, cursor, REFUSED) !== null;
                if (!sent) ctx.noteBank('moving');
                sent = true;
                unanswered = [...unanswered.filter(p => !sending.includes(p)), ...sending];
                const results = yield* sendAll([...actions, ...tail]);
                for (const p of sending) p.unsent = true;
                for (const [i, owner] of owners.entries()) {
                    const r = results[i]!;
                    if (r.success) owner.unsent = false;
                    else owner.refusedSend = r.message;
                }
                // Nothing left the client: waiting would only time out.
                if (owners.every((_, i) => !results[i]!.success)) {
                    // Lost with the line or the game client: what is still to go goes to the next one, once a click
                    // whose answer alone was lost has had time to show.
                    if (owners.some((_, i) => results[i]!.reason !== 'disconnected')) stop = true;
                    if (!stop) yield* ticks(LOST_SEND_TICKS);
                    s = ctx.state();
                    break;
                }
                const wentBehind: BotAction[] = [];
                for (const [i, action] of behind.entries()) {
                    const r = results[actions.length + i]!;
                    if (r.success) wentBehind.push(action);
                    else yield* log(`${action.reason}, sent behind the last bank click, refused: ${r.message}`);
                }
                if (wentBehind.length > 0) {
                    walkedOff ||= wentBehind.some(x => x.type === 'walkTo');
                    opts.sentBehind?.(wentBehind);
                }
                // None of what was to shut the bank left the client: the close does it.
                if (behind.length > 0 && wentBehind.length === 0) yield* send(close);
                const w = yield* confirmBatch(ctx, {
                    label: `bank transfer of ${sending.map(p => p.name).join(', ')}`,
                    packets: actions.length + behind.length,
                    before: s,
                    progress: st => sending.map(p => movedIn(st, p, asNote)).join(),
                    done: st => sending.every(p => landed(st, p, asNote)) && (!closing || bankClosed(st)),
                    refused,
                    ...(!closing && { shut: st => !st.bank.isOpen }),
                    packetWait: BANK_TRANSFER_WAIT_TICKS,
                });
                s = w.state;
                // A refusal ends the resends; the moves not sent yet still go.
                if (refused(s)) stop = true;
                unanswered = unanswered.filter(p => !over(s, p, asNote));
                unsent = later;
            }
        }
    } finally {
        // The record is worked out from the pack: after a close in the same tick the server sends no bank update,
        // and a stop (a plan's `until`) can cancel the op on the very state that first shows the pack changed.
        // Moves the pack does not show yet are not guessed: the counts are then not sure.
        if (sent) {
            const now = ctx.state();
            const counts = bankAfter(listed, now, pending, asNote);
            ctx.noteBank({ counts, sure: unanswered.every(p => over(now, p, asNote)) });
        }
    }
    return pending.map(p => moveResult(s, p, asNote));
}
