// The start of each run of a route (a leg, a prep, a bank open): a death before it is no death of it.
import type { BotWorldState } from '../../../sdk/types';
import { DEATH_MESSAGE, lastSystemMessage } from '../poison';
import type { RunSession } from './session';

/** Ticks after a death before the next run starts. */
export const RESPAWN_SETTLE_TICKS = 20;

/**
 * Right after a respawn the death message is still of this tick and the combat flag still up: a run started then ends
 * `died` at once, a second death that never was, so the rest of RESPAWN_SETTLE_TICKS is waited out, by a new process too.
 * From here on only a death since this start is the run's own (RunSession.startTick, read by its epilogue): held at the
 * process's, the end of every later leg that failed was told as one more death. An unreadable state is the run's to report.
 * A death between two runs, in this wait too, is no run's end: lib/deaths.ts, which sees every state, tells it.
 */
export async function startRun(
    session: Pick<RunSession, 'startTick'>,
    state: () => BotWorldState | null,
    waitTicks: (n: number) => Promise<unknown>,
): Promise<void> {
    for (let now = state(); now; now = state()) {
        session.startTick = now.tick;
        const since = now.tick - lastSystemMessage(now.gameMessages, DEATH_MESSAGE);
        if (since < 0 || since >= RESPAWN_SETTLE_TICKS) return;
        // no more ticks: the client is gone, which the run finds out
        const waited = await waitTicks(RESPAWN_SETTLE_TICKS - since).then(
            () => true,
            () => false,
        );
        if (!waited || state()?.tick === now.tick) return;
    }
}
