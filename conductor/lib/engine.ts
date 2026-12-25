// Runs one task to its TaskResult: the start checks (engine/start.ts), what an earlier run left open or on
// (engine/leftovers.ts), the loop, and the end (engine/finish.ts). Each loop the first guard (the shared ones in
// lib/interrupts.ts, then the task's own) whose `when()` holds runs, else the first of the task's steps whose `when()`
// passes. A generator step is interpreted (core/interpret.ts) with the same guards and the stops,
// watchdog and step budget as `onTick`, so they act at every tick of its waits.
// All I/O goes through the injected driver and sinks, so tests run a task on a TimelineDriver.
import { tradeClosed } from '../actions/decline-trade';
import { type Guard, guardsUnder, interpret, type Interpretation, TickStall } from '../core/interpret';
import type { Command, Op } from '../core/op';
import type { BotWorldState } from '../../sdk/types';
import { type AnyTaskDef, type ExecuteOptions, TaskRun } from './engine/run';
import { AsyncGuard, type End, engineEnd, isOp, strayPromise, unexpected } from './engine/end';
import { finishRun } from './engine/finish';
import { RunGuards } from './engine/guards';
import {
    closeLeftover,
    dropLeftoverPrayers,
    LEFTOVER_PRAYERS_STEP,
    LEFTOVER_STEP,
    leftOpen,
    leftoverPrayers,
    protectOn,
} from './engine/leftovers';
import { badCall, declineOldTrade, unfitWorld } from './engine/start';
import { progressSignature, RunWatch } from './engine/watch';
import { sleep } from './env';
import { guardLabel, isAttacked, lowHpGuard } from './interrupts';
import type { Outcome, TaskResult } from './task';
import { tickRateFields } from './tick-rate';
import { errMessage } from './util';

/** Consecutive loops with no applicable step before the run fails (covers mid-animation gaps). */
const MAX_IDLE_LOOPS = 20;
/**
 * Step completions (of any steps) that end on the tick they started on with the progress signature unchanged,
 * all on one tick, before the run is stuck. A guard run, an idle loop, a tick advance or a signature change
 * resets the count. A real step waits (the tick advances) or changes something; several cheap steps
 * resolving in one tick are a handful, so 50 is far above any legitimate chain and trips in well under a
 * second of a step that returns at once forever. The watchdog cannot: it is wall-clock and sized to the
 * task's longest legitimate silence (minutes), while such a loop spins hundreds of times a tick.
 */
export const MAX_NO_EFFECT_STEPS = 50;
/**
 * Commands other than waits a generator step may yield within one tick before the run fails: it
 * bounds a loop of commands that settle without a tick passing, which guards and stops never see.
 */
export const MAX_STEP_COMMANDS = 1000;

/** A zero-tick wait: a point where the interpreter calls `onTick`, which then cancels the step. */
const CHECKPOINT: Command = { type: 'wait', label: 'command cap', until: () => false, ticks: 0 };

export async function executeTask(def: AnyTaskDef, opts: ExecuteOptions): Promise<TaskResult> {
    const run = new TaskRun(def, opts);
    run.emit({
        type: 'start',
        task: def.name,
        bot: opts.botName,
        params: opts.rawParams,
        stops: opts.stops,
        ...tickRateFields(opts.tickRate?.get()),
    });
    run.rateLog.started();
    const refused = badCall(run) ?? (tradeClosed(run.initial) ? null : await declineOldTrade(run)) ?? unfitWorld(run);
    return finishRun(run, refused ?? (await play(run)));
}

/** Plays the run from its first step to whatever ends it. */
async function play(run: TaskRun): Promise<End> {
    const { driver, ctx } = run;
    const guards = new RunGuards(run);
    run.guards = guards;
    const loop = new Loop(run, new RunWatch(run), guards);
    let at = posOf(run.initial);
    try {
        const leftover = await loop.closeLeftover();
        if (leftover) return leftover;
        for (;;) {
            run.loops++;
            const s = driver.state();
            ctx.previousPos = at;
            at = posOf(s);
            const end = await loop.turn(s);
            if (end) return end;
        }
    } catch (e) {
        if (e instanceof TickStall) return engineEnd('stuck', 'tick-stall', e.message);
        if (e instanceof AsyncGuard) return engineEnd('error', 'async', e.message);
        run.emit({ type: 'exception', message: errMessage(e), stack: e instanceof Error ? e.stack : undefined });
        return engineEnd('error', 'threw', `${run.lastStep ?? 'setup'} threw: ${errMessage(e)}`);
    }
}

const posOf = (s: BotWorldState) => (s.player ? { x: s.player.worldX, z: s.player.worldZ } : null);

class Loop {
    private idleLoops = 0;
    /**
     * Step completions (across different steps) with no tick advance and no signature change, all on the
     * tick `noEffectTick` (MAX_NO_EFFECT_STEPS); guards, idle loops and a new tick reset it.
     */
    private noEffectSteps = 0;
    private noEffectTick = -1;
    /** The prayers a process before this one left on have still to be looked at. */
    private prayersPending: boolean;

    constructor(
        private readonly run: TaskRun,
        private readonly watch: RunWatch,
        private readonly guards: RunGuards,
    ) {
        this.prayersPending = !!run.opts.runStart?.pending;
    }

    async closeLeftover(): Promise<End | null> {
        const { run } = this;
        const what = leftOpen(run, run.driver.state());
        return what === null ? null : this.runOpening(LEFTOVER_STEP, closeLeftover(run.ctx, what));
    }

    /** One loop on the state `s`: a guard, a step, or a tick waited for one. */
    async turn(s: BotWorldState): Promise<End | null> {
        const over = this.watch.check(s);
        if (over) return over;
        const guard = this.guards.all.find(g => {
            if (g.when(s)) return true;
            g.cleared?.();
            return false;
        });
        // Ahead of all but what keeps the bot alive, and the clicks are waited for.
        if (this.prayersPending && !guard?.critical && guard?.name !== guardLabel(lowHpGuard.name)) {
            this.prayersPending = false;
            const on = leftoverPrayers(this.run, s);
            this.run.opts.runStart!.pending = isAttacked(s) && protectOn(s);
            if (on.length) return this.runOpening(LEFTOVER_PRAYERS_STEP, dropLeftoverPrayers(this.run.ctx, on));
        }
        const end = guard ? await this.runGuard(guard, s) : await this.runStep(s);
        if (end === 'idle') return null;
        // Yield to the macrotask queue: a step that returns without awaiting I/O (e.g. a
        // dialog guard that stays applicable) would otherwise loop on microtasks only
        // and starve the watchdog and websocket frames.
        await sleep(0);
        return end;
    }

    private begin(name: string): void {
        this.idleLoops = 0;
        this.run.begin(name);
    }

    /** Runs what clears something left over, under the critical guards alone. */
    private runOpening(name: string, op: Op<Outcome>): Promise<End | null> {
        this.begin(name);
        this.run.stepRuns[name] = 1;
        return this.runOp(name, op, this.guards.critical);
    }

    private async runGuard(guard: Guard, s: BotWorldState): Promise<End | null> {
        this.begin(guard.name);
        this.noEffectSteps = 0;
        const out = guard.run(s);
        return isOp(out)
            ? this.runOp(guard.name, out, guardsUnder(this.guards.all, guard))
            : this.run.endOf(guard.name, out);
    }

    /** Runs the first step that applies; `idle` for none, after a tick. */
    private async runStep(s: BotWorldState): Promise<End | 'idle' | null> {
        const { run } = this;
        const { def, ctx, driver, stepRuns } = run;
        // Every step's `when`, so a step that stopped applying loses its streaks even in a loop
        // where an earlier step runs.
        const applies = def.steps.map(st => st.when(ctx));
        for (const [i, st] of def.steps.entries()) if (!applies[i]) run.streaks.delete(st);
        const step = def.steps[applies.indexOf(true)];
        if (!step) {
            this.noEffectSteps = 0;
            // Nothing applicable can be a transient state (mid-animation); give it a few ticks.
            if (++this.idleLoops > MAX_IDLE_LOOPS)
                return engineEnd('failed', 'no-step', 'no step applies to the current state');
            await driver.nextTick();
            return 'idle';
        }
        this.begin(step.name);
        stepRuns[step.name] = (stepRuns[step.name] ?? 0) + 1;
        run.running = step;
        let end: End | null;
        try {
            const out = step.run(ctx);
            // A generator is an op, anything else is the outcome of a step that only decided. That
            // value is trusted to be an Outcome: an object without fail/done is read as no outcome,
            // and a string or number makes `'fail' in x` throw, which surfaces as the step having
            // thrown.
            if (strayPromise(out))
                return engineEnd(
                    'error',
                    'async',
                    `step "${step.name}" returned a promise: async steps are not supported`,
                );
            end = isOp(out) ? await this.runOp(step.name, out, this.guards.all) : run.endOf(step.name, out);
        } finally {
            run.running = null;
        }
        return end ?? this.withoutEffect(step.name, s, driver.state());
    }

    /** Counts a step that ended on the state it began on; the run's end once that goes on. */
    private withoutEffect(step: string, before: BotWorldState, after: BotWorldState): End | null {
        if (after.tick !== before.tick || progressSignature(after) !== progressSignature(before)) {
            this.noEffectSteps = 0;
            return null;
        }
        if (before.tick !== this.noEffectTick) this.noEffectSteps = 0;
        this.noEffectTick = before.tick;
        if (++this.noEffectSteps <= MAX_NO_EFFECT_STEPS) return null;
        return engineEnd(
            'stuck',
            'no-effect-loop',
            `step ${step} completed ${this.noEffectSteps} times with no tick or state change`,
        );
    }

    /**
     * Interprets one step or guard op under `active`, with the stops, watchdog, tick budget and command
     * cap as `onTick`: the first of them to end the run cancels the op at its next check. No wall-clock
     * limit: a client that stops ticking is TickStall, and every command the live driver forwards is
     * bounded by the SDK's own timeouts.
     */
    private async runOp(name: string, op: Op<Outcome>, active: readonly Guard[]): Promise<End | null> {
        const { run, watch } = this;
        const { view: driver, firedAt, stepBudgetTicks } = run;
        const startTick = driver.state().tick;
        let ending: End | null = null;
        let overrun: End | null = null;
        let countedTick = startTick;
        let commandsThisTick = 0;

        const outOfTime = (s: BotWorldState): End | null =>
            s.tick - startTick > stepBudgetTicks
                ? engineEnd(
                      'stuck',
                      'step-timeout',
                      `step "${name}" ran over ${stepBudgetTicks} ticks (${run.stepTimeoutMs / 1000}s)`,
                  )
                : null;
        const onTick = (s: BotWorldState): string | null => {
            if (s.tick !== countedTick) {
                countedTick = s.tick;
                commandsThisTick = 0;
            }
            ending ??= watch.check(s) ?? overrun ?? outOfTime(s);
            return ending?.reason ?? null;
        };
        /** Counts one command; true for the first past the cap this tick. */
        const count = () => {
            if (++commandsThisTick !== MAX_STEP_COMMANDS + 1) return false;
            overrun = engineEnd(
                'failed',
                'command-cap',
                `step "${name}" yielded over ${MAX_STEP_COMMANDS} commands in one tick (a loop that never waits?)`,
            );
            return true;
        };

        run.opStartTick = startTick;
        let r: Interpretation<Outcome>;
        try {
            r = await interpret(capped(op, count), { driver, guards: active, onTick, firedAt });
        } finally {
            run.opStartTick = null;
        }
        switch (r.kind) {
            case 'returned':
                return run.endOf(name, r.value);
            case 'aborted':
                return run.endOf(r.by, r.outcome);
            case 'cancelled':
                return ending ?? unexpected(name, r);
        }
    }
}

/**
 * Delegates to `op`, counting each command other than a wait with `count`. When `count` reports the
 * cap just passed, it yields a zero-tick wait in place of that command, where `onTick` reports the
 * overrun and the interpreter cancels the step, running its `finally` blocks. Hand-rolled because
 * `yield*` can't count.
 */
function* capped<T>(op: Op<T>, count: () => boolean): Op<T> {
    let resume: { value: unknown } | { error: unknown } = { value: undefined };
    for (;;) {
        const r: IteratorResult<Command, T> = 'error' in resume ? op.throw(resume.error) : op.next(resume.value);
        if (r.done) return r.value;
        const cmd: Command = r.value;
        if (cmd.type !== 'wait' && cmd.type !== 'critical' && count()) {
            try {
                yield CHECKPOINT;
            } catch (error) {
                resume = { error };
                continue;
            }
        }
        try {
            resume = { value: yield cmd };
        } catch (error) {
            resume = { error };
        }
    }
}
