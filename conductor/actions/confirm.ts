// Not ported: sdk/actions.ts has no batch-confirm method; closest upstream is withdrawItem @ 4c2069cc0.
//
// The wait after a batch of click packets sent together (core/op sendAll): a bank transfer's or a purchase's.
import type { BotWorldState } from '../../sdk/types';
import { type Op, PACKETS_A_TICK, wait, type WaitResult } from '../core/op';
import type { ActionContext } from './context';

/**
 * Ticks, past those the packets take to be read, a part-made batch must stand unchanged before what is missing is
 * sent again: the state shows a send one or two ticks on (lib/state-lag.ts).
 */
export const BATCH_SETTLE_TICKS = 3;
/** Ticks after the bank was seen shut by something else (a hit) in which what the server had read by then still shows. */
const SHUT_SETTLE_TICKS = 2;
/** Ticks without change that end a batch the game has refused: its message is a tick ahead of its items. */
const REFUSED_SETTLE_TICKS = 2;

export interface Batch {
    label: string;
    /** How many packets were sent. */
    packets: number;
    /** The state they were sent from. */
    before: BotWorldState;
    /** What the batch changes, as one comparable string. */
    progress: (s: BotWorldState) => string;
    /** Nothing more is to be waited for; `moved` says whether `progress` differs from `before`'s. */
    done: (s: BotWorldState, moved: boolean) => boolean;
    /** The game has said why it did less than asked. */
    refused: (s: BotWorldState) => boolean;
    /** What the batch goes to was shut, and not by the batch: the server drops the packets it had not read. */
    shut?: (s: BotWorldState) => boolean;
    /** Ticks a batch of which nothing has arrived may stand. */
    packetWait: number;
}

/**
 * Waits until the batch is done, or has stood unchanged too long: `packetWait` with nothing arrived, the reading
 * time and BATCH_SETTLE_TICKS part-made, REFUSED_SETTLE_TICKS once refused; SHUT_SETTLE_TICKS after it was `shut`.
 */
export function* confirmBatch(ctx: ActionContext, batch: Batch): Op<WaitResult> {
    const { progress, done, refused, packetWait } = batch;
    const reading = Math.ceil(batch.packets / PACKETS_A_TICK);
    const unmoved = progress(batch.before);
    let seen = unmoved;
    let changedAt = ctx.state().tick;
    let shutAt: number | undefined;
    return yield* wait(
        batch.label,
        st => {
            const now = progress(st);
            if (done(st, now !== unmoved)) return true;
            if (now !== seen) {
                seen = now;
                changedAt = st.tick;
            }
            if (batch.shut?.(st)) shutAt ??= st.tick;
            if (shutAt !== undefined && st.tick - shutAt >= SHUT_SETTLE_TICKS) return true;
            const patience = refused(st)
                ? REFUSED_SETTLE_TICKS
                : now === unmoved
                  ? packetWait
                  : reading + BATCH_SETTLE_TICKS;
            return st.tick - changedAt >= patience;
        },
        reading + 2 * packetWait,
    );
}
