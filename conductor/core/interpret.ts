// Runs an op to completion against a Driver. Every wait is checked on every tick against the
// engine's stops/watchdog (`onTick`), then the guards, then the wait's own predicate and budget, so
// interrupts are handled here once instead of inside each op. Waiting is only `driver.nextTick()`:
// no timers, so a scripted driver runs a thousand ticks in microtasks.
import type { ActionResult, BotAction, BotWorldState, NearbyLoc } from '../../sdk/types';
import type { BankNote } from '../actions/context';
import { errMessage } from '../lib/util';
import { Cancelled, type Command, criticalDelta, type Op, type Outcome, type WaitResult } from './op';

export interface Driver {
    /** The latest published state. */
    state(): BotWorldState;
    /**
     * Resolves with the next published state. The interpreter races commands against ticks and drops
     * the loser, so a driver must accept a call while an earlier one is pending and resolve every
     * pending caller with the next state. Rejects with TickStall when the client has stopped
     * publishing, so no wait hangs forever.
     */
    nextTick(): Promise<BotWorldState>;
    /**
     * Resolves half a tick after the newest state arrived; at once where time does not pass or ticks are short. What is
     * sent on arrival reaches a server 235 ms away about 45 ms before its next tick, so a state that comes 50 ms late
     * costs a tick; half a tick later it lands in the middle of one. True when it waited. No method here is optional: a
     * wrapper that forgot to pass one on would drop what it does without a word.
     */
    midTick(): Promise<boolean>;
    send(action: BotAction): Promise<ActionResult>;
    scan(radius?: number): Promise<NearbyLoc[]>;
    log(msg: string, data?: Record<string, unknown>): void;
    screenshot(label: string): Promise<string | null>;
    /** What an op says of the moves it makes in the bank (ActionContext.noteBank). A driver with no bank record drops it. */
    noteBank(note: BankNote): void;
    /** Whether this market owner still knows of a theft (ActionContext.robbed); null: not known here, nothing keeps them. */
    robbed(owner: string): boolean | null;
    /** Milliseconds, for the engine's watchdog and `minutes:` stops; ops use `state.tick`. */
    now(): number;
}

/** No new tick for too long: the client is gone or frozen. The engine ends the run `stuck`. */
export class TickStall extends Error {
    override name = 'TickStall';
}

export type GuardOutcome = Outcome;

export interface Guard {
    name: string;
    when(state: BotWorldState): boolean;
    /** `abort` cancels the running op, then runs `run`; `suspend` runs `run`, then resumes the same wait. */
    policy: 'abort' | 'suspend';
    /** Also fires inside `uninterruptible` sections (death, wilderness). */
    critical?: boolean;
    /**
     * A life is at stake (low HP): no guard that `yieldsToUrgent` runs inside its handler, and it fires inside a
     * suspend guard's.
     */
    urgent?: boolean;
    /** A suspend guard that spends ticks on a box (dialog, interface): off under an urgent guard. */
    yieldsToUrgent?: boolean;
    /** Given the state the guard fired on. Return the outcome directly when nothing needs doing in game. */
    run(state: BotWorldState): GuardOutcome | Op<GuardOutcome>;
    /**
     * Called whenever `when` is checked and false, so the guard's owner can end an episode (eats
     * since HP went low) without `when` having side effects. A guard that isn't checked (inside
     * `uninterruptible`, already fired this tick, or behind one that fired) isn't cleared.
     */
    cleared?(): void;
}

export type Interpretation<T> =
    | { kind: 'returned'; value: T }
    /**
     * `outcome` is what the guard returned (a suspend guard only aborts with a `done`/`fail`), or a
     * `fail` when a suspend guard still held after MAX_SUSPEND_STREAK handler runs in a row.
     */
    | { kind: 'aborted'; by: string; outcome: GuardOutcome }
    | { kind: 'cancelled'; reason: string };

interface InterpretOptions {
    driver: Driver;
    /** Priority order: the first whose `when` holds fires. */
    guards?: readonly Guard[];
    /**
     * The engine's stops and watchdog. Called on every check of every wait, so often several times
     * per tick (keep it idempotent; dedupe on `state.tick`), and on each tick while a command is
     * pending. A reason cancels the op, even inside `uninterruptible`. While a command is pending it
     * acts once the command settles: nothing here times a command out, so the driver must settle every
     * one (the live driver's are bounded by the SDK's own timeouts).
     */
    onTick?: (state: BotWorldState) => string | null;
    /**
     * Guard name -> the tick a suspend guard last fired on, so it fires at most once per tick even
     * across waits. Pass one map per task run to carry it across steps.
     */
    firedAt?: Map<string, number>;
}

/** Ticks a cancelled op's cleanup may take; a command still pending past this abandons the rest. */
export const CLEANUP_TICKS = 10;
/** Commands a cancelled op's cleanup may yield; more most likely means a `catch` swallowed Cancelled. */
export const CLEANUP_COMMANDS = 20;
/**
 * Handler runs in a row (the guard never seen clear between them) a suspend guard gets within one
 * wait before the run fails. Only a backstop against a handler that can't clear its guard: judging
 * progress is the guard's job. Each page of a multi-page dialog is one run, so this sits well above
 * the longest dialogs while still ending a stuck one within about 25 ticks.
 */
export const MAX_SUSPEND_STREAK = 25;
/**
 * Microtasks a forwarded command gets to settle before the interpreter asks for a tick, so an
 * already-resolved promise (a scripted send) consumes no tick.
 */
const SETTLE_HOPS = 20;

/**
 * How many sends of an op are refused after one of its was lost with the connection. More than any row belonging together;
 * past them an op that never waits is let go on.
 */
export const LOST_ROW = 12;
const NOT_SENT: ActionResult = {
    success: false,
    message: 'not sent: a send before it in the same row was lost with the connection',
    reason: 'disconnected',
    phase: 'dispatch',
};
const lostSend = (cmd: Command, r: Resume): boolean =>
    'value' in r &&
    (cmd.type === 'send'
        ? (r.value as ActionResult).reason === 'disconnected'
        : cmd.type === 'send-all' && (r.value as ActionResult[]).some(x => x.reason === 'disconnected'));

type Interrupt = { guard: Guard; state: BotWorldState } | { cancel: string };
type Resume = { value: unknown } | { error: unknown };
type Wait = Extract<Command, { type: 'wait' }>;
type Forwarded = Extract<Command, { type: 'send' | 'send-all' | 'scan' | 'log' | 'screenshot' }>;
/** Looks at each state while a command runs; non-null stops watching. */
type Watch<S> = (state: BotWorldState) => S | null;
/** A forwarded command settled, or a watch stopped it while still pending. */
type Forwarding<S> = { resume: Resume } | { stop: S; settled: Promise<Resume> };

const settle = (p: Promise<unknown>): Promise<Resume> =>
    p.then(
        value => ({ value }),
        error => ({ error }),
    );

const PENDING = Symbol('pending');
/** Resolves with PENDING after roughly `n` microtasks: no timer, so still instant in tests. */
const microtasks = (n: number): Promise<typeof PENDING> =>
    n > 0 ? Promise.resolve().then(() => microtasks(n - 1)) : Promise.resolve(PENDING);

const advance = <R>(op: Op<R>, r: Resume) => ('error' in r ? op.throw(r.error) : op.next(r.value));

const isOp = (x: GuardOutcome | Op<GuardOutcome>): x is Op<GuardOutcome> =>
    typeof x === 'object' && x !== null && 'next' in x;

/**
 * The guards on while `guard`'s own op runs. Under an abort guard: the critical ones (death while
 * regenerating HP), those ranked above it, and the suspend ones (a level-up dialog); not a lower
 * abort guard, which would cancel the handler of a more urgent one (eating while under attack).
 * Under an urgent guard: not the suspend ones that yield to it (a prayer flick goes on). Under a suspend guard: the
 * urgent and critical ones.
 */
export function guardsUnder(guards: readonly Guard[], guard: Guard): Guard[] {
    if (guard.policy === 'suspend') return guards.filter(g => g !== guard && (g.urgent || g.critical));
    const rank = guards.indexOf(guard);
    return guards.filter(
        (g, i) =>
            g !== guard && (g.critical || i < rank || (g.policy === 'suspend' && !(guard.urgent && g.yieldsToUrgent))),
    );
}

const sendLabel = (action: BotAction) => `send ${action.type} (${action.reason})`;

/** A forwarded command as logs name it: a send by its action, as many sends may be in flight in one op. */
const labelOf = (cmd: Forwarded): string => {
    if (cmd.type === 'send') return sendLabel(cmd.action);
    if (cmd.type === 'send-all') return `${cmd.actions.length} sends (${cmd.actions[0]?.reason ?? 'none'}, ...)`;
    return cmd.type;
};

const describe = (i: Interrupt) => ('cancel' in i ? `stop "${i.cancel}"` : `guard ${i.guard.name}`);

/** The wait's result on `s`, or null to keep waiting. An `until` that throws is thrown into the op. */
function waitResult(cmd: Wait, s: BotWorldState, from: number): Resume | null {
    try {
        if (cmd.until(s)) return { value: { kind: 'met', state: s } satisfies WaitResult };
    } catch (error) {
        return { error };
    }
    return s.tick - from >= cmd.ticks ? { value: { kind: 'timeout', state: s } satisfies WaitResult } : null;
}

export function interpret<T>(op: Op<T>, opts: InterpretOptions): Promise<Interpretation<T>> {
    const { driver } = opts;
    const onTick = opts.onTick ?? (() => null);
    const firedAt = opts.firedAt ?? new Map<string, number>();

    // async, so a driver method that throws synchronously still becomes a rejection.
    const exec = async (cmd: Forwarded): Promise<unknown> => {
        switch (cmd.type) {
            case 'send':
                return driver.send(cmd.action);
            case 'send-all':
                if (cmd.midTick) await driver.midTick();
                // Each send is issued before any is awaited: they reach the client in this order.
                return Promise.all(cmd.actions.map(a => driver.send(a)));
            case 'scan':
                return driver.scan(cmd.radius);
            case 'log':
                return driver.log(cmd.msg, cmd.data);
            case 'screenshot':
                return driver.screenshot(cmd.label);
            default:
                throw new Error(`unknown command ${JSON.stringify((cmd as { type: unknown }).type)}`);
        }
    };

    /**
     * Waits for `cmd`, watching its first state and every tick after; its budget counts from tick
     * `from`. `resumed` (after a suspend handler) checks `until` and the budget before watching again.
     */
    const waitFor = async <S>(cmd: Wait, watch: Watch<S>, from: number, resumed = false) => {
        let s = driver.state();
        const first = resumed ? waitResult(cmd, s, from) : null;
        if (first) return first;
        for (;;) {
            const stop = watch(s);
            if (stop) return { stop };
            const r = waitResult(cmd, s, from);
            if (r) return r;
            s = await driver.nextTick();
        }
    };

    /** Runs a forwarded command, watching each tick that passes before it settles. */
    const forward = async <S>(cmd: Forwarded, watch: Watch<S>): Promise<Forwarding<S>> => {
        const settled = settle(exec(cmd));
        for (;;) {
            // Before each tick request, so a command that settles mid-tick doesn't also take the next one.
            const soon = await Promise.race([settled, microtasks(SETTLE_HOPS)]);
            if (soon !== PENDING) return { resume: soon };
            const next = driver.nextTick();
            const r = await Promise.race([settled, next.then(tick => ({ tick }))]);
            if ('tick' in r) {
                const stop = watch(r.tick);
                if (stop) return { stop, settled };
                continue;
            }
            // The command won, but a tick that arrived with it is still watched rather than dropped unseen.
            const late = await Promise.race([next, microtasks(SETTLE_HOPS)]);
            const stop = late === PENDING ? null : watch(late);
            return stop ? { stop, settled } : { resume: r };
        }
    };

    /**
     * Cancels `target` and drives its `finally` blocks with guards and onTick off, within
     * CLEANUP_TICKS and CLEANUP_COMMANDS. Never throws: what goes wrong is logged and the
     * interrupt's outcome stands.
     */
    const cleanup = async (target: Op<unknown>, why: string): Promise<void> => {
        const deadline = driver.state().tick + CLEANUP_TICKS;
        const watch: Watch<string> = s => (s.tick > deadline ? `past the ${CLEANUP_TICKS}-tick cap` : null);
        let resume: Resume = { error: new Cancelled(why) };
        for (let commands = 0; ; commands++) {
            let step: IteratorResult<Command, unknown>;
            try {
                step = advance(target, resume);
            } catch (e) {
                if (!(e instanceof Cancelled)) driver.log(`cleanup threw: ${errMessage(e)}`);
                return;
            }
            if (step.done) {
                driver.log('cleanup: the op caught Cancelled and returned instead of rethrowing it');
                return;
            }
            const cmd: Command = step.value;
            if (commands === CLEANUP_COMMANDS) {
                driver.log(`cleanup abandoned: over ${CLEANUP_COMMANDS} commands (does a catch swallow Cancelled?)`);
                return;
            }
            let r: Resume | { stop: string };
            let label: string = cmd.type;
            try {
                if (cmd.type === 'critical') r = { value: undefined };
                else if (cmd.type === 'wait') {
                    label = `wait "${cmd.label}"`;
                    r = await waitFor(cmd, watch, driver.state().tick);
                } else {
                    label = labelOf(cmd);
                    const f: Forwarding<string> = await forward(cmd, watch);
                    // Abandoning a command can't stop it: it may still act while the guard runs.
                    r = 'stop' in f ? { stop: `${f.stop} (still running)` } : f.resume;
                }
            } catch (e) {
                driver.log(`cleanup abandoned: ${errMessage(e)}`);
                return;
            }
            if ('stop' in r) {
                driver.log(`cleanup abandoned: ${label} ${r.stop}`);
                return;
            }
            resume = r;
        }
    };

    const run = async <R>(target: Op<R>, guards: readonly Guard[]): Promise<Interpretation<R>> => {
        /** `uninterruptible` nesting depth; above 0 only critical guards fire. */
        let depth = 0;
        let cancelled = false;
        const cancel = async (why: string) => {
            if (cancelled) return;
            cancelled = true;
            await cleanup(target, why);
        };

        /** `streak` (one wait's suspend runs in a row per guard) is cleared for a guard seen not holding. */
        const check = (s: BotWorldState, streak?: Map<string, number>): Interrupt | null => {
            const reason = onTick(s);
            if (reason) return { cancel: reason };
            for (const g of guards) {
                if (depth > 0 && !g.critical) continue;
                if (g.policy === 'suspend' && firedAt.get(g.name) === s.tick) continue;
                if (!g.when(s)) {
                    streak?.delete(g.name);
                    g.cleared?.();
                    continue;
                }
                if (g.policy === 'suspend') firedAt.set(g.name, s.tick);
                return { guard: g, state: s };
            }
            return null;
        };

        const runGuard = (g: Guard, s: BotWorldState, active: readonly Guard[]) => {
            const out = g.run(s);
            return isOp(out) ? run(out, active) : Promise.resolve({ kind: 'returned' as const, value: out });
        };

        const asAborted = (guard: Guard, r: Interpretation<GuardOutcome>): Interpretation<R> =>
            r.kind === 'returned' ? { kind: 'aborted', by: guard.name, outcome: r.value } : r;

        /** Acts on an interrupt; null when a suspend guard handled it and `target` carries on. */
        const react = async (i: Interrupt, during?: string): Promise<Interpretation<R> | null> => {
            if ('cancel' in i) {
                await cancel(i.cancel);
                return { kind: 'cancelled', reason: i.cancel };
            }
            const { guard, state } = i;
            driver.log(`guard ${guard.name} (${guard.policy})`, { tick: state.tick, ...(during && { during }) });
            if (guard.policy === 'abort') {
                await cancel(`guard ${guard.name}`);
                return asAborted(guard, await runGuard(guard, state, guardsUnder(guards, guard)));
            }
            const r = await runGuard(guard, state, guardsUnder(guards, guard));
            if (r.kind === 'returned' && !r.value) return null;
            await cancel(r.kind === 'cancelled' ? r.reason : `guard ${guard.name}`);
            return asAborted(guard, r);
        };

        const runWait = async (cmd: Wait): Promise<Resume | Interpretation<R>> => {
            const from = driver.state().tick;
            const streak = new Map<string, number>();
            for (let resumed = false; ; resumed = true) {
                const r = await waitFor(cmd, s => check(s, streak), from, resumed);
                if (!('stop' in r)) return r;
                const i = r.stop;
                if ('guard' in i && i.guard.policy === 'suspend') {
                    const { name } = i.guard;
                    const runs = (streak.get(name) ?? 0) + 1;
                    streak.set(name, runs);
                    if (runs > MAX_SUSPEND_STREAK) {
                        const fail = `${name} still held after ${MAX_SUSPEND_STREAK} handler runs in a row in wait "${cmd.label}"`;
                        await cancel(`guard ${name}`);
                        return { kind: 'aborted', by: name, outcome: { fail } };
                    }
                }
                const end = await react(i);
                if (end) return end;
            }
        };

        const runForward = async (cmd: Forwarded): Promise<Resume | Interpretation<R>> => {
            const f = await forward(cmd, s => {
                const i = check(s);
                if (i) driver.log(`${describe(i)} waits for ${labelOf(cmd)} to settle`);
                return i;
            });
            if ('resume' in f) return f.resume;
            const resume = await f.settled;
            const end = await react(f.stop, cmd.type);
            if (!end) return resume;
            if ('error' in resume)
                driver.log(`${labelOf(cmd)} failed after ${describe(f.stop)}: ${errMessage(resume.error)}`);
            return end;
        };

        /**
         * Set while the op may be inside a row of sends that lost one: the rest is wrong without it (a prayer toggled on
         * after the off that was not sent goes off). Over once the op has waited for a tick.
         */
        let lost: { tick: number; refused: number } | null = null;
        let resume: Resume = { value: undefined };
        for (;;) {
            // An exception the op throws propagates as is: its own finally blocks have already run.
            const step: IteratorResult<Command, R> = advance(target, resume);
            if (step.done) return { kind: 'returned', value: step.value };
            const cmd: Command = step.value;
            let next: Resume | Interpretation<R>;
            try {
                if (cmd.type === 'critical') {
                    const delta = criticalDelta(cmd);
                    depth += delta;
                    next = delta ? { value: undefined } : { error: new Error('forged critical marker') };
                } else if (cmd.type === 'wait') {
                    next = await runWait(cmd);
                    if (lost && driver.state().tick !== lost.tick) lost = null;
                } else if (lost && lost.refused < LOST_ROW && (cmd.type === 'send' || cmd.type === 'send-all')) {
                    lost.refused++;
                    next = { value: cmd.type === 'send' ? NOT_SENT : cmd.actions.map(() => NOT_SENT) };
                } else {
                    next = await runForward(cmd);
                    if (!('kind' in next) && lostSend(cmd, next)) lost = { tick: driver.state().tick, refused: 0 };
                }
            } catch (e) {
                // A guard, onTick or the driver threw: the op still gets its cleanup before the error propagates.
                await cancel(`error: ${errMessage(e)}`);
                throw e;
            }
            if ('kind' in next) return next;
            resume = next;
        }
    };

    return run(op, opts.guards ?? []);
}
