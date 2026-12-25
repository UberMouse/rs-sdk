// The parts of run-task.ts's end of a run that decide something: which endings may log the bot out (lib/epilogue.ts
// `leave`), and the one bounded wait a killed run gets. Here so tests can reach them.
import type { BotSDK } from '../../sdk/index';
import type { BotWorldState } from '../../sdk/types';
import { withEpilogueResult } from './epilogue';
import type { SafeTracker } from './epilogue/safe-spot';
import { exposedBy } from './exposure';
import { inFight } from './interrupts';
import type { PlanResult } from './plan';
import { isPoisoned } from './poison';
import type { RouteStopKind } from './route-result';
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
 * does it), nor when it was refused for how it would be played: it did not start.
 */
export const routeEndLeaves = (stop: RouteStopKind, stopping: boolean): boolean =>
    !stopping && stop !== 'client-settings' && stop !== 'gateway';

/**
 * For when the signal path's epilogue added nothing: the cut one's record, `safe` instead of `cut short` when `state`
 * (null with the SDK gone) shows the bot neither in a fight, poisoned nor exposed.
 */
export function settleCut(cut: TaskResult, state: BotWorldState | null, safe: SafeTracker | null): TaskResult {
    const ep = cut.epilogue;
    const p = state?.player;
    if (ep?.ended !== 'cut short' || !state || !p || !state.inGame) return cut;
    if (inFight(state) || isPoisoned(state, safe?.poisonedAt?.() ?? null) || exposedBy(state, safe?.attacks?.()))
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
/** A timer this much late was held up with the whole process. */
const LATE_MS = 50;
/** A state is waited for at least this long from the end: after a hold of the process the one held is old, its client not silent. */
export const FRESH_STATE_MS = 1_000;

/**
 * When the newest state came in, by this process's clock. The gateway stamps each by its own, which may be another
 * machine's: the quickest arrival seen says how far apart the two are. A state that waited out a hold of this process
 * keeps the time it came.
 */
export function arrivals(sdk: Pick<BotSDK, 'onStateUpdate' | 'getStateReceivedAt'>): () => number {
    let apart = Infinity;
    sdk.onStateUpdate(() => (apart = Math.min(apart, Date.now() - sdk.getStateReceivedAt())));
    return () => sdk.getStateReceivedAt() + (Number.isFinite(apart) ? apart : 0);
}

/**
 * Waits for a state that came in after `asked`, the end of the run, so that a bot is not left on what was true before a hold
 * of the process. Not when the one held shows `trouble` already, and no longer than for a silent client (EPILOGUE_SILENT_MS).
 * The wait is counted in turns of SILENCE_POLL_MS: a hold of the process within one is no silence of the client, whose states wait
 * to be read after it. After a last turn that ended late there is one more, two at most: they are read only then.
 */
export async function freshState(o: {
    asked: number;
    cameAt(): number;
    trouble(): boolean;
    nextTick(): Promise<unknown>;
}): Promise<void> {
    let waited = 0;
    let late = false;
    while (o.cameAt() < o.asked && !o.trouble()) {
        const left = Math.max(o.cameAt() + EPILOGUE_SILENT_MS - o.asked, FRESH_STATE_MS) - waited;
        if (left <= 0 && (!late || left <= -2 * SILENCE_POLL_MS)) return;
        const turn = left > 0 ? Math.min(left, SILENCE_POLL_MS) : SILENCE_POLL_MS;
        const from = Date.now();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const silent = new Promise<'silent'>(resolve => (timer = setTimeout(() => resolve('silent'), turn)));
        // A driver that refuses a tick is closed, or its client gone: what is held is all there is.
        const what = await Promise.race([
            o.nextTick().then(
                () => 'came' as const,
                () => 'closed' as const,
            ),
            silent,
        ]);
        clearTimeout(timer);
        if (what === 'closed') return;
        const took = Date.now() - from;
        late = what === 'silent' && took - turn > LATE_MS;
        waited += what === 'silent' ? turn : Math.min(turn, took);
    }
}

/**
 * Closes an epilogue's driver (`close`) once the client has been silent for EPILOGUE_SILENT_MS, looking every
 * SILENCE_POLL_MS and never at once: after a hold just before, the states that waited are read in the first turn. Not while the bot logs out (`loggingOut`): a client that has left publishes nothing, and the
 * logout has its own watch. A look that comes late comes after a hold of the process: the states of that time are read first.
 * Returns the stop.
 */
export function closeWhenSilent(o: {
    stateAge(): number;
    loggingOut(): boolean;
    close(silentMs: number): void;
}): () => void {
    let looked = Date.now();
    const look = () => {
        const held = Date.now() - looked >= 2 * SILENCE_POLL_MS;
        looked = Date.now();
        const age = o.stateAge();
        if (held || o.loggingOut() || age < EPILOGUE_SILENT_MS) return;
        stop();
        o.close(age);
    };
    const watch = setInterval(look, SILENCE_POLL_MS);
    const stop = () => clearInterval(watch);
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
