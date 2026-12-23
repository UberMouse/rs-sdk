// Ops are generators that yield commands to an interpreter (interpret.ts) instead of touching the
// SDK, so every wait is a point where guards, stops and cancellation can act, and an op runs the same
// against the live game or a scripted timeline. Compose ops with `yield*`; the helpers below give
// each command a typed result.
import type { ActionResult, BotAction, BotWorldState, NearbyLoc } from '../../sdk/types';

export type Pred = (state: BotWorldState) => boolean;

/**
 * What a task step or guard reports: nothing to carry on, or `done`/`fail` to end the run. `code` is a stable
 * name for why (TaskResult.code), which a plan can branch on where the sentence may be reworded; the task or
 * guard declares each code it returns (TaskDef.outcomes).
 */
export type Outcome = void | { done: string; code?: string } | { fail: string; code?: string };

const critical = Symbol('critical');

/** Brackets an `uninterruptible` section. Only this module can make one; the interpreter checks identity. */
interface CriticalMarker {
    readonly type: 'critical';
    readonly [critical]: 1 | -1;
}

const ENTER: CriticalMarker = { type: 'critical', [critical]: 1 };
const EXIT: CriticalMarker = { type: 'critical', [critical]: -1 };

/** +1 entering an `uninterruptible` section, -1 leaving one, 0 for a marker not made here. */
export const criticalDelta = (m: CriticalMarker): number => (m === ENTER || m === EXIT ? m[critical] : 0);

/** Player packets the server reads from one client in one tick (ClientGameProtCategory.USER_EVENT); the rest wait. */
export const PACKETS_A_TICK = 5;
/**
 * The most packets a bank transfer or a purchase sends before it reads what they did: four ticks of the server's
 * reading, so a guard's eat, walk or close queued behind them is read on the fifth, inside the cleanup close wait.
 * Also well under the lite runner's 64-action queue.
 */
export const BATCH_PACKETS = 20;

export type Command =
    | { type: 'send'; action: BotAction }
    | { type: 'send-all'; actions: readonly BotAction[]; midTick?: boolean }
    | { type: 'wait'; label: string; until: Pred; ticks: number }
    | { type: 'scan'; radius?: number }
    | { type: 'log'; msg: string; data?: Record<string, unknown> }
    | { type: 'screenshot'; label: string }
    | CriticalMarker;

export type Op<T> = Generator<Command, T, unknown>;

/** `met` when `until` held, `timeout` when the tick budget ran out first; `state` is the deciding tick. */
export type WaitResult = { kind: 'met' | 'timeout'; state: BotWorldState };

/**
 * Thrown into an op at its current command to cancel it, so every `finally` up the `yield*` stack
 * runs and may itself yield commands. (`gen.return()` can't do this: once an inner `finally` yields,
 * the frames above resume as if the inner op had returned normally.) A `catch` in an op must
 * rethrow it: start the catch with `rethrowIfCancelled(e)`.
 */
export class Cancelled extends Error {
    override name = 'Cancelled';
}

export function rethrowIfCancelled(e: unknown): void {
    if (e instanceof Cancelled) throw e;
}

// Each helper narrows the interpreter's untyped resume value once, so call sites need no casts.

export function* send(action: BotAction): Op<ActionResult> {
    return (yield { type: 'send', action }) as ActionResult;
}

/**
 * Sends `actions` in order without waiting for one before the next, so the client writes them together and the
 * server reads as many in one tick as it takes (5 player packets; the rest wait in order for the next tick). The
 * results come back in the order of `actions`. Confirm the whole batch from the state afterwards.
 * `midTick` is for a beat, whose batches must be handled a set number of ticks apart: see Driver.midTick.
 */
export function* sendAll(actions: readonly BotAction[], opts: { midTick?: boolean } = {}): Op<ActionResult[]> {
    return (yield { type: 'send-all', actions, ...(opts.midTick && { midTick: true }) }) as ActionResult[];
}

/**
 * Wait until `until` holds, for at most `maxTicks` game ticks from now. Checks the current state
 * first. Ticks a suspend guard's handler spends inside the wait count against `maxTicks`.
 */
export function* wait(label: string, until: Pred, maxTicks: number): Op<WaitResult> {
    return (yield { type: 'wait', label, until, ticks: maxTicks }) as WaitResult;
}

/** Let `n` game ticks pass and return the state then; `ticks(0)` returns the current state. */
export function* ticks(n: number): Op<BotWorldState> {
    return (yield* wait(`ticks:${n}`, () => false, n)).state;
}

/** The SDK's extended-range loc scan. */
export function* scan(radius?: number): Op<NearbyLoc[]> {
    return (yield { type: 'scan', radius }) as NearbyLoc[];
}

export function* log(msg: string, data?: Record<string, unknown>): Op<void> {
    yield { type: 'log', msg, data };
}

/** Best-effort PNG path; null on clients that don't render. */
export function* screenshot(label: string): Op<string | null> {
    return (yield { type: 'screenshot', label }) as string | null;
}

/**
 * Runs `op` with only `critical` guards able to fire (mid-withdraw, mid-trade). Nests. The engine's
 * stops and watchdog (`onTick`) still cancel it.
 */
export function* uninterruptible<T>(op: Op<T>): Op<T> {
    yield ENTER;
    try {
        return yield* op;
    } finally {
        yield EXIT;
    }
}
