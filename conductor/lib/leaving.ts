// The parts of run-task.ts's end of a run that decide something: which endings may log the bot out (lib/epilogue.ts
// `leave`), and the one bounded wait a killed run gets. Here so tests can reach them.
import type { BotWorldState } from '../../sdk/types';
import { endangered, type SafeTracker, withEpilogueResult } from './epilogue';
import { exposedBy } from './exposure';
import type { PlanResult } from './plan';
import { isPoisoned } from './poison';
import type { RouteStopKind } from './route';
import type { TaskResult } from './task';

/**
 * A route leg's epilogue may log out only when the leg did not end done: after a done leg the next one takes over. So it does
 * in a `--go-on` route after one that failed at a counter with the shelf sold out: put off, or waited for, where the route's own end
 * looks after the bot. Logged out here, the route would end, and a new login be spent on the leg that has just failed.
 */
export const legMayLogOut = (r: Pick<PlanResult, 'status' | 'soldOut' | 'atCounter'>, goOn = false): boolean =>
    r.status !== 'done' && !(goOn && r.atCounter && r.soldOut?.length);

/**
 * Whether the route's end looks after the bot as one to be left. Not while the run is being stopped (the signal path
 * does it), nor after a shadow's one leg (the shadow tool runs the next), nor when it was refused for how it would be played: it did not start.
 */
export const routeEndLeaves = (stop: RouteStopKind, stopping: boolean): boolean =>
    !stopping && stop !== 'shadow-leg' && stop !== 'client-settings' && stop !== 'gateway';

/**
 * For when the signal path's epilogue added nothing: the cut one's record, `safe` instead of `cut short` when `state`
 * (null with the SDK gone) shows the bot neither endangered, poisoned nor exposed.
 */
export function settleCut(cut: TaskResult, state: BotWorldState | null, safe: SafeTracker | null): TaskResult {
    const ep = cut.epilogue;
    const p = state?.player;
    if (ep?.ended !== 'cut short' || !state || !p || !state.inGame) return cut;
    if (endangered(state) || isPoisoned(state, safe?.poisonedAt?.() ?? null) || exposedBy(state, safe?.attacks?.()))
        return cut;
    const { cutShort: _, ...rest } = ep;
    const settled = { ...rest, ended: 'safe' as const, hpAfter: p.hp, maxHp: p.maxHp, inCombat: p.combat.inCombat };
    return withEpilogueResult(cut, settled, state);
}

/**
 * No state from the client for this long and a killed run's epilogue has nothing to act with: its client has exited or its link is
 * silent, and waiting for ticks (the driver's stall, or the kill's wall) only holds up the client that replaces it.
 */
export const EPILOGUE_SILENT_MS = 5_000;
const SILENCE_POLL_MS = 500;

/**
 * Closes an epilogue's driver (`close`) once the client has been silent for EPILOGUE_SILENT_MS, looking at once and then
 * every SILENCE_POLL_MS. Not while the bot logs out (`loggingOut`): a client that has left publishes nothing, and the
 * logout has its own watch. Returns the stop.
 */
export function closeWhenSilent(o: {
    stateAge(): number;
    loggingOut(): boolean;
    close(silentMs: number): void;
}): () => void {
    let watch: ReturnType<typeof setInterval> | undefined;
    const stop = () => clearInterval(watch);
    const look = () => {
        const age = o.stateAge();
        if (o.loggingOut() || age < EPILOGUE_SILENT_MS) return;
        stop();
        o.close(age);
    };
    watch = setInterval(look, SILENCE_POLL_MS);
    look();
    return stop;
}

/** How long an epilogue closed by the wall is given to hand back what it did. */
export const WALL_SETTLE_MS = 1000;

/**
 * A killed run's epilogue, all of it under one wall of `wallMs`: the run's own epilogue, if one is in flight, is cut
 * (`close` closes its driver) and `run` is given what it returned, to run the signal path's in its place. When the wall
 * wins, the driver open then is closed so it stops sending; what it hands back within WALL_SETTLE_MS counts, else
 * `fallback`.
 */
export async function signalEpilogue<C, R>(o: {
    wallMs: number;
    inFlight: Promise<C> | null;
    close(): void;
    run(cut: C | null): Promise<R>;
    fallback: R;
    settleMs?: number;
}): Promise<R> {
    let expired = false;
    const flow = (async (): Promise<R> => {
        let cut: C | null = null;
        if (o.inFlight) {
            o.close();
            // its failure is no reason to leave the bot without one
            cut = await o.inFlight.catch(() => null);
        }
        return expired ? o.fallback : o.run(cut);
    })();
    let wall: ReturnType<typeof setTimeout> | undefined;
    let settle: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            flow,
            new Promise<R>(resolve => {
                wall = setTimeout(() => {
                    expired = true;
                    o.close();
                    settle = setTimeout(() => resolve(o.fallback), o.settleMs ?? WALL_SETTLE_MS);
                }, o.wallMs);
            }),
        ]);
    } finally {
        clearTimeout(wall);
        clearTimeout(settle);
    }
}
