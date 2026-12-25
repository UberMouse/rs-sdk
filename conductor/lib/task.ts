// The task contract: a deterministic, LLM-free bot program the conductor can
// dispatch with params and stop conditions, and that always ends in one
// structured TaskResult.
//
// A task is an ordered list of steps; every loop the first step whose `when()`
// passes runs. Shared guards (lib/interrupts.ts) act before every step and at the
// waits of generator steps, so no task has to handle death, low HP, blocking
// dialogs or leftover modals itself; a task adds its own threats the same way
// with `guards`. A watchdog ends runs that stop making progress. A step's `run`
// is a generator op (core/op.ts), or a plain function that only decides. A task never reaches
// the SDK: it reads the state and acts through ops, which the engine's driver carries out.
import type { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import type { BankNote } from '../actions/context';
import type { HeldQueue } from '../actions/held-queue';
import type { Pathfinder } from '../actions/paths';
import type { WalkWorld } from './walk-graph';
import type { Op, Outcome } from '../core/op';
import type { Epilogue } from './epilogue';
import type { AllowableGuard, TaskGuard } from './interrupts';
import type { OwedPrayer, OwedPrayers } from './owed-prayers';
import type { WhenAttacked } from './player-guard';
import type { ClockInfo } from '../local/clock/info';
import type { FailStreak } from './streak';
import { TICK_MS } from './util';
import { taskStuckWindowMs } from './stuck-window';

/** What a step may report. Returning nothing means "keep looping". */
export type { Outcome };

/** Memory of a task that declares no `memory` factory: untyped scratch, narrowed on read. */
export type UntypedMemory = Record<string, unknown>;

/** A named count, for "N failures" style limits. */
export interface Counter {
    /** Add `by` (default 1) and return the new value. */
    add(by?: number): number;
    reset(): void;
}

export interface TaskContext<P = unknown, M extends object = UntypedMemory> {
    botName: string;
    params: P;
    /** Current world state (the driver's latest); throws if the client has published none. */
    state(): BotWorldState;
    log(msg: string, data?: Record<string, unknown>): void;
    /** Game tick the run started at; messages from earlier ticks are not this run's. */
    readonly startTick: number;
    /** State shared between steps for one run (remembered targets), from the task's `memory` factory. */
    memory: M;
    /**
     * A run-scoped count; the same name returns the same count. Names starting `area.` belong to
     * lib/area.ts. For "N in a row" counts that should end when a step stops applying, use `streak`.
     */
    counter(name: string): Counter;
    /**
     * A count owned by the step now running: the engine resets a step's streaks whenever it checks
     * that step's `when` and gets false, so it counts runs in a row while the step keeps applying.
     * Throws outside a step's `run`.
     */
    streak(name: string): Counter;
    /** Every inventory slot is used. */
    inventoryFull(): boolean;
    /** Straight-line tiles from the bot to (x, z); Infinity when there is no player. */
    distanceTo(x: number, z: number): number;
    /** Where the bot stood at the start of the previous loop (the engine sets it); null without a player. */
    previousPos: { x: number; z: number } | null;
    /** The guards the task turned off for this run (GuardRun.allowed; the engine sets it). */
    allowed?: readonly string[];
    /** The run may walk into the Wilderness (GuardRun.entersWilderness; the engine sets it). */
    entersWilderness?: boolean;
    /** Where the walkTo op gets its routes (ActionContext); unset, the SDK's collision data. */
    readonly pathfinder?: Pathfinder;
    /** Where the walkTo op plans its way (ActionContext); unset, the world index's. */
    readonly walkWorld?: WalkWorld;
    /**
     * The bank's count of an item by name as last seen open: the plan's record before this run, then what the run's
     * own states show (ActionContext); 0 for an item the record does not list. Unset when no plan has seen the bank
     * open.
     */
    bank?(item: string): number;
    /** What an op says of the moves it makes in the bank (ActionContext.noteBank). */
    noteBank(note: BankNote): void;
    /** Counts that `name`, which can silently not run, did (TaskResult.ran). */
    tally(name: string): void;
    /** ActionContext.prayerLanding. */
    prayerLanding?(index: number): boolean;
    /** ActionContext.prayerClicked. */
    prayerClicked?(index: number): boolean;
    /** ActionContext.robbed. */
    robbed(owner: string): boolean | null;
    /** The item actions the run does while it walks (ActionContext); unset when its phase carries none. */
    readonly carry?: HeldQueue;
    /**
     * Ticks the running generator step (or guard op) has left of its budget (stepBudgetTicks): waiting
     * this many more is within it, one more ends the run `stuck`. Undefined outside one. An op that
     * waits long (walkTo) caps itself to it (ActionContext).
     */
    stepTicksLeft(): number | undefined;
    /**
     * The running task's name, `silent` list and watchdog window (taskStuckWindowMs): a declared fail streak
     * (lib/streak.ts) checks it is listed, a shared walk step that the window covers it (assertWindowCovers).
     */
    readonly task: {
        readonly name: string;
        readonly silent?: readonly (FailStreak | number)[];
        readonly stuckAfterMs: number;
    };
}

export interface Step<P = unknown, M extends object = UntypedMemory> {
    name: string;
    /**
     * The first step whose `when` passes runs this loop. The engine checks every step's `when` on
     * each loop no guard takes, so it must be pure: count "N in a row" with `ctx.streak`, which the
     * engine resets when `when` is false.
     */
    when(ctx: TaskContext<P, M>): boolean;
    /**
     * Two shapes. `*run` (a generator) is the normal one: it is interpreted, so guards act at its waits,
     * and stops, the watchdog and the step timeout cancel it there. A plain `run` that returns an
     * Outcome (or nothing) is for a step that only decides: it runs to its end in one go and the
     * guards act before and after it.
     */
    run(ctx: TaskContext<P, M>): Op<Outcome> | Outcome;
}

export interface TaskDef<S extends z.ZodType = z.ZodType, M extends object = UntypedMemory> {
    name: string;
    /**
     * What the task does, when it ends done or failed, and what it refuses; its first sentence is the task's
     * line in the `--list` index. Not a walk through the params: each is described on its field (`.describe()`).
     */
    description: string;
    params: S;
    /**
     * Rules that span params or come from preflight, one plain sentence each ("`use` or `option`, not both"):
     * JSON Schema drops `.refine`, so the catalog says them here.
     */
    rules?: string[];
    /**
     * Each code the task's steps can end the run with (`{ fail, code }` or `{ done, code }`, TaskResult.code),
     * mapped to one sentence on when it happens. A code is lower-case kebab-case (OUTCOME_CODE). A step ending
     * with a code not declared here ends the run `error`; a guard declares its own (TaskGuard.outcomes).
     */
    outcomes?: Record<string, string>;
    /** Verified spots, example params objects and where the task is used ("used by"), one string each. */
    spots?: string[];
    /** A fresh `ctx.memory` for each run; its return type types `ctx.memory`. Default `{}`, untyped. */
    memory?(): M;
    /**
     * Shown every state the run is given, whoever waited for it (a step, an op, a guard, the wait for a fight's end), before
     * anything goes by it, the same one often: for what a step must know of the states between its own looks. It only
     * keeps notes in the run's memory.
     */
    sees?(memory: NoInfer<M>, state: BotWorldState): void;
    /**
     * Guards this task handles itself (e.g. `dialog` for a task that drives dialogs); off for the
     * whole run. The critical guards, `death` and `wilderness`, cannot be allowed here (`allowWilderness`
     * is the Wilderness opt-in).
     */
    allow?: readonly AllowableGuard[];
    /**
     * Guards this task handles itself only for some params, added to `allow` (combat with `stopOnDialog` leaves
     * a quest dialog open for the next phase, so the dialog guard must not answer it). Every other run keeps the guard.
     */
    allowGuards?(params: z.infer<S>): readonly AllowableGuard[];
    /**
     * This task's own guards (being attacked while skilling), checked after the shared ones in this
     * order, at the same points and with the same episodes. Names must differ from the shared guards'.
     */
    guards?: readonly TaskGuard[];
    /**
     * Guards that depend on the params (a prayer flick for the prayer the run names), added after `guards`. Unlike
     * `guards` they also stay on in the settle after a stop or an end, so only a guard that is safe there (it never
     * ends the run) belongs here.
     */
    guardsFor?(params: z.infer<S>): readonly TaskGuard[];
    /**
     * The engine refuses to start a run in combat. A task that is the way out of a fight (travel with
     * `flee`) opts in here, per its params and the state the run starts in (combat starts when its attacker
     * is one of its targets); every other task keeps the refusal.
     */
    startInCombat?(params: z.infer<S>, state: BotWorldState): boolean;
    /**
     * Asked as a `done` run ends in a fight: true hands the fight on to the next phase at once, rather than waiting for
     * it to end (`drink`: one click, and the fight goes on). With no next phase, run-task's epilogue takes the fight.
     */
    handsOver?(ctx: TaskContext<z.infer<S>, M>): boolean;
    /**
     * The Wilderness guard ends a run in the Wilderness. A task whose work is there (the Wilderness agility
     * course) opts out of it, per its params; every other task keeps the guard. `death` still ends the run.
     * Such a run has auto-retaliate off from its first action to its end (playerFightGuard); not one that answers
     * `'leaves'`: it may be found there but never goes in.
     */
    allowWilderness?(params: z.infer<S>): boolean | 'leaves';
    /**
     * What another player's attack in the Wilderness makes of the run (lib/player-guard.ts), asked as it comes: `ends` (the
     * default) gets the bot away and ends the run `attacked`; `goes-on` gets it away and goes on, for a run that leads out by
     * itself; `own-way` leaves the way out to the task's steps, where only they know one. It prays and eats in every case.
     */
    whenAttacked?(params: z.infer<S>, state: BotWorldState): WhenAttacked;
    /** The run works with auto-retaliate off and sets it back itself: the guard that turns it on again stands back. */
    retaliatesOff?(params: z.infer<S>): boolean;
    /**
     * The low-hp guard eats held food as always, but at low HP with none held it neither ends
     * the run nor rests in place (resting would abort the step every loop): for a task whose way of surviving
     * low HP is to keep going (travel with `flee` walks out of the fight to somewhere safe). Every other task keeps the
     * guard's fail. `death` still ends the run.
     */
    keepGoingWithoutFood?(params: z.infer<S>): boolean;
    /**
     * The run is itself healing the bot, with food the caller chose. While this holds, nothing hits the bot and it is not
     * near death (lib/calm.ts, asked at every check), the low-HP guard and the bite at a run's end leave the eating to it.
     */
    healsItself?(state: BotWorldState, params: z.infer<S>): boolean;
    /**
     * A failed run that leaves the bot under attack at low HP is the plan's to follow up: it chooses its next phase at once,
     * without the shared `disengage` in between (lib/plan/escape.ts). For a step of a way out whose next step is one too.
     */
    failsToPlan?(params: z.infer<S>): boolean;
    /**
     * The state holds a dialog this task's run keeps open for the next phase (combat with `stopOnDialog`: Morgan
     * Le Faye's choice at Sir Mordred's death). While it holds, the low-hp guard does not eat (the eat would close
     * the dialog), and a `done` run ending on it skips the fight settle and the eat before leaving, so the next
     * `talk` finds the dialog open. Not a level-up page, which the task clicks away itself. The hold applies only to
     * a `done` end (the settle and eat before leaving) and only above the engine's HP floor
     * (`HOLD_HP_FLOOR_MIN` / `HOLD_HP_FLOOR_FRACTION`); at or below it the guard eats even if that closes the dialog.
     */
    holdsDialog?(params: z.infer<S>, state: BotWorldState): boolean;
    /**
     * Runs before the engine waits out the fight a `done` run ends in (not when it hands over), on the same terms as
     * `onEnd`: for state the run changed that the fight needs back (combat's auto-retaliate after Magic).
     */
    beforeSettle?(ctx: TaskContext<z.infer<S>, M>): Op<void>;
    /**
     * Best-effort cleanup once as the run ends, whatever ended it (done, fail, a stop, the watchdog), after any
     * fight has settled and the low-HP eat before leaving has run: for state the task changed that would outlast
     * it (combat's prayers). An op like a step's, under no guards and no stops; it should cost a few ticks and
     * must be a no-op when there is nothing to undo.
     * Never fails the run: a throw is logged.
     * `fightTaken`: the run ended `done` in a fight that the plan's next phase goes on with at once; never at a stop or at
     * the plan's end. `prayers` takes those the run leaves to be switched off, so that nothing here waits for a click.
     */
    onEnd?(ctx: TaskContext<z.infer<S>, M>, end: { fightTaken: boolean; prayers: OwedPrayers }): Op<void>;
    /**
     * The prayers the run switches on or off itself, by name: one of them that a run before it left to be switched off
     * (lib/owed-prayers.ts) is not clicked beside it.
     */
    holdsPrayers?(params: z.infer<S>): readonly string[];
    /**
     * Counts and warnings for the result (`TaskResult.diagnostics` / `warnings`), read once as the run ends: what
     * the run saw that its decisions did not use (targets in view outside the area, lib/area-watch.ts). Never
     * changes the run's status; a throw is logged. Return empty parts when there is nothing to say.
     */
    diagnostics?(ctx: TaskContext<z.infer<S>, M>): { diagnostics?: Record<string, unknown>; warnings?: string[] };
    /** Checked once before the loop; return a reason to refuse to start. */
    preflight?(ctx: TaskContext<z.infer<S>, M>): string | null;
    /** `NoInfer`: `memory` alone types `M`; a shared step factory's default (`object`) must not widen it. */
    steps: Step<z.infer<S>, NoInfer<M>>[];
    /**
     * Everything that can keep the task from changing XP, position, HP or inventory: its declared fail streaks
     * (lib/streak.ts) and other silent stretches in ticks. defineTask and the engine size `stuckAfterMs`
     * from it (taskStuckWindowMs), so a task gives one or the other; a fail streak not listed here throws when used.
     */
    silent?: (FailStreak | number)[];
    /** Watchdog: end as `stuck` when XP, position, inventory and HP are all unchanged this long. Default DEFAULT_STUCK_AFTER_MS (watchdog.ts). */
    stuckAfterMs?: number;
    /**
     * A single step.run() longer than this ends the run as `stuck`, enforced as a tick budget
     * (stepBudgetTicks). Default DEFAULT_STEP_TIMEOUT_MS (engine/run.ts); raise it for steps that walk far.
     */
    stepTimeoutMs?: number;
    /**
     * A run of this task that changes nothing is a wait, not a stall (the `wait` task): a plan leaves a run of it
     * that its phase's `until` ended out of the idle rail (runPlan), bounded by DEFAULT_MAX_WAITS consecutive `until`-ended waits, of any phase. A run that ends any other way counts as usual.
     */
    waits?: true;
    /**
     * A task that only looks, such as the quest journal read. In a plan (runPlan), the acting runs around a look are
     * judged as if it had not run. A look does not become `v.last`. It leaves `skip` and `prevDone` as they were. It
     * does not age the journal (`v.journalAge`). It is not counted by the idle rail or by `maxWaits`.
     *
     * Two things still count. A look during which a journal text changed resets the idle run, since that change is
     * progress. And consecutive looks, of any phase, are counted on their own: `maxIdlePhases` of them with no acting
     * run between ends the plan failed.
     */
    observes?: true;
}

/** A generator step's tick budget: its `stepTimeoutMs` in ticks, rounded up, as the engine enforces it. */
export const stepBudgetTicks = (stepTimeoutMs: number): number => Math.ceil(stepTimeoutMs / TICK_MS);

/** What an outcome code looks like: lower-case kebab-case. */
export const OUTCOME_CODE = /^[a-z][a-z0-9-]*$/;

/**
 * Throws naming `owner` on a declared code that is not OUTCOME_CODE or a sentence that is empty. defineTask
 * checks a task's and its guards' declarations; the engine checks a run's again, for a def built without it.
 */
export function checkOutcomes(owner: string, outcomes: Record<string, string> | undefined): void {
    for (const [code, sentence] of Object.entries(outcomes ?? {})) {
        if (!OUTCOME_CODE.test(code))
            throw new Error(`${owner}: outcome code "${code}" is not lower-case kebab-case (${OUTCOME_CODE})`);
        if (typeof sentence !== 'string' || sentence.trim() === '')
            throw new Error(`${owner}: outcome code "${code}" has no sentence on when it happens`);
    }
}

export function defineTask<S extends z.ZodType, M extends object = UntypedMemory>(def: TaskDef<S, M>): TaskDef<S, M> {
    checkOutcomes(`task "${def.name}"`, def.outcomes);
    for (const g of def.guards ?? []) checkOutcomes(`guard "${g.name}" of task "${def.name}"`, g.outcomes);
    if (!def.silent) return def;
    return { ...def, stuckAfterMs: taskStuckWindowMs(def) };
}

export type TaskStatus = 'done' | 'failed' | 'stuck' | 'error';

export interface TaskResult {
    task: string;
    bot: string;
    runId: string;
    /** The runId of the plan this run was a phase of; absent for a run of its own. */
    partOf?: string;
    /** The engine's tick length in ms when the run began (see lib/tick-rate.ts); absent in a run before it was recorded (400) and beside `tickMsUnknown`. */
    tickMs?: number;
    /** The tick length could not be measured (the run was warned): no rate can be computed from `durationMs`. */
    tickMsUnknown?: true;
    /** The client published at the end of each tick (TickRate.tickEnd): ticks compare only with runs that did too. */
    tickEnd?: boolean;
    /** The client sent opposite prayer clicks in one packet (TickRate.prayersPaired); absent when not known. */
    prayersPaired?: boolean;
    /** The run was a rehearsal on a virtual clock (conductor/local/clock/); absent in real time. Its `durationMs` is virtual. */
    clock?: ClockInfo;
    status: TaskStatus;
    reason: string;
    /**
     * The step or guard whose outcome ended the run (`interrupt:death` for the death guard); absent when
     * the run ended some other way (a stop, the watchdog, the step budget, a preflight refusal).
     */
    endedBy?: string;
    /**
     * Why the run ended, by name: the code of the outcome that ended it (TaskDef.outcomes), or the engine's own for a
     * refusal or end of its making (EngineCode in lib/engine/end.ts); absent for a `done` or a fail that carried none.
     */
    code?: string;
    /** A plan's: the `eatBelow` of its last phase that had one, for the epilogue. */
    eatBelow?: number;
    params: unknown;
    durationMs: number;
    loops: number;
    /** Step name -> times it ran. Shows what the run actually spent its time on. */
    stepRuns: Record<string, number>;
    lastStep: string | null;
    xpGained: Record<string, number>;
    levelsGained: Record<string, { from: number; to: number }>;
    /** Item name -> net change in inventory count over the run. */
    inventoryDelta: Record<string, number>;
    finalPos: { x: number; z: number; level: number } | null;
    hp: { current: number; max: number } | null;
    /** In combat when the run ended, an unsafe state to leave the bot in; null when unknown. */
    inCombat: boolean | null;
    screenshots: string[];
    logFile: string;
    /**
     * How often each guard, wait, refusal and fallback acted, by name (lib/ran.ts); a plan's sums its phases' and its
     * own. Absent only where it is not known: a run that never got to its engine.
     */
    ran?: Record<string, number>;
    /**
     * Counts from the task's `diagnostics` hook (area tasks: idleTicks, seenOutsideAreaTicks, nearestOutsideArea) and the
     * engine's `teleportsLeftOut` (walks that left a better teleport out for want of runes; a plan's result sums its
     * phases'); absent when empty.
     */
    diagnostics?: Record<string, unknown>;
    /** What a runner should act on though the run ended well (a matching target idled past outside the area); absent when none. */
    warnings?: string[];
    /**
     * The run ended `done` holding a dialog open for the next phase (`TaskDef.holdsDialog`, as the engine judged it
     * at the end): nothing after the run may act on the bot, the epilogue included. A plan carries it only when its
     * own status is `done` and its last phase run held the dialog; any other plan status has no key. Absent otherwise.
     */
    holdsDialog?: true;
    /** Protection prayers the engine switched on in the run's last fight and left on: the run failed in it, or holds a dialog. */
    prayersLeftOn?: string[];
    /** Prayers still to be seen off (lib/owed-prayers.ts): the plan's next run gets them. */
    prayersOwed?: OwedPrayer[];
    /** Protections left on where the bot is not safe, for the epilogue to switch off (ExecuteOptions.unsafeEnd). */
    prayersKept?: string[];
    /**
     * What run-task did to keep the bot alive after the run (lib/epilogue.ts), when it left it under attack, poisoned
     * or, with nothing to take it over, where it may be attacked (`ended: 'logged out'`: its client has exited); absent
     * otherwise, and when the run holds a dialog for a next one (`holdsDialog`). The status, reason, `durationMs` and `xp` are the
     * run's own and exclude the epilogue; `hp`, `finalPos` and `inCombat` are re-read after it. The NDJSON `result`
     * event is written before the epilogue runs: the epilogue is in the RESULT line and in a separate `epilogue` event.
     */
    epilogue?: Epilogue;
    /** A nudge run-task adds for the runner reading the RESULT (a chain of plain runs); absent normally. */
    hint?: string;
    /** The plan run's own watchdog findings, as WATCHDOG lines (lib/live-watchdog.ts); run-task adds it, absent when none. */
    watchdog?: string[];
}

/**
 * What of a run is known once it has ended, before its result is built: what a plan phase's `counts` reads.
 * `diagnostics`, `tickMs` and `stepRuns` are missing while the engine asks whether the fight it ended in is waited out.
 */
export type EndedRun = Pick<
    TaskResult,
    'status' | 'reason' | 'code' | 'endedBy' | 'xpGained' | 'inventoryDelta' | 'diagnostics' | 'tickMs'
> &
    Partial<Pick<TaskResult, 'stepRuns'>>;

/** The eat line a run fought by: a plan's last phase's, else its own `eatBelow` param. */
export function eatLineOf(result: Pick<TaskResult, 'eatBelow' | 'params'>): number | undefined {
    const own = (result.params as { eatBelow?: unknown } | undefined)?.eatBelow;
    return result.eatBelow ?? (typeof own === 'number' ? own : undefined);
}

/** Where a run's output goes: its NDJSON log, the console and screenshots. Tests pass in-memory ones. */
export interface Sinks {
    /** Appends one event to the run's log; the sink stamps the time. */
    event(event: Record<string, unknown>): void;
    /** One line of human-readable output. */
    print(line: string): void;
    /** A PNG of the game canvas; resolves to its path, or null on clients that don't render. May throw. */
    screenshot(label: string): Promise<string | null>;
}
