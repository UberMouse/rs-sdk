// A plan composes catalog tasks: an ordered list of phases, each a whole executeTask run, chosen
// from the world state every time one ends (design: conductor/docs/plans.md). Choosing from state
// rather than from a position in a list is what lets a plan resume on any inventory.
//
// The runner does with phases what the engine does with steps: the first phase whose `when` holds
// runs; it ends early through an external stop (the plan's stops, the plan's `until`, the phase's
// `until`); its outcome either loops back to selection or ends the plan. Every phase run gets its
// own driver, log and recording from `newPhaseRun`, so each replays like a task run.
//
// runPlan wires the pieces in plan/: the run's state (run.ts), the view its predicates read (view.ts), the kit and
// needs (kit.ts), the settle reads (settle.ts) and the result (result.ts).
import type { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import type { HeldRecipe } from '../actions/held-queue';
import type { Pathfinder } from '../actions/paths';
import type { Driver } from '../core/interpret';
import { executeTask, PREFLIGHT_REASON } from './engine';
import { unknownParamsReason } from './param-keys';
import { guardLabel } from './interrupts';
import type { QuestProgress } from './quests';
import { inventoryCounts } from './run-ledger';
import type { SlayerTask } from './slayer';
import type { FloorResult } from './floor-check';
import { tickRateFields, type TickRateSource } from './tick-rate';
import type { TimeShare, TimeShareResult } from './time-share';
import { checkStops, describeStop, type StopCondition, validateStops } from './stop';
import type { Sinks, TaskDef, TaskResult, TaskStatus } from './task';
import { errMessage } from './util';
import { fetchKit, keepKit, needLabel, shortBankNeeds, shortNeeds } from './plan/kit';
import { finish, killedResult, tally } from './plan/result';
import {
    bankRecord,
    closeRun,
    emitPhaseEnd,
    observe,
    phaseEndTick,
    phaseOptions,
    phaseStartAt,
    PlanRun,
    stateOrNull,
} from './plan/run';
import { idleSignature, settlePhase, stableSignature } from './plan/settle';
import { type Reads, recordReads, viewOf } from './plan/view';

export { needLabel, shortBankNeeds, shortNeeds } from './plan/kit';
export { PHASE_SETTLE_READS, PLAN_SETTLE_TICKS } from './plan/settle';
export { planView, type PlanViewContext, type Reads, recordReads } from './plan/view';

/** `TaskResult.endedBy` of a run the death guard ended. */
const DEATH_GUARD = guardLabel('death');

/** What a plan's predicates read: the world now, plus what the plan has seen and done so far. */
export interface PlanView {
    state: BotWorldState;
    /** Inventory count; a string is an exact item name (case-insensitive). */
    inv(item: string | RegExp): number;
    full: boolean;
    /** Free inventory slots. */
    free: number;
    /** Bank count as last seen open during this plan; undefined until the bank has been seen open. */
    bank(item: string | RegExp): number | undefined;
    /** Base level; throws on an unknown skill. */
    level(skill: string): number;
    /**
     * A quest's progress as the quest tab shows it: 'none' (red), 'started' (yellow) or 'done' (green). The id is the
     * `questlist:` name of lib/quests.ts; throws on an unknown id. A state with no quest tab reads 'none'.
     */
    quest(id: string): QuestProgress;
    /** Whether the quest tab shows the quest complete (green). */
    questDone(id: string): boolean;
    /** Hit points; `{ current: 0, max: 0 }` in a state with no player (the client is not in game). */
    hp: { current: number; max: number };
    /** Finished runs of that phase in this plan; throws on a name the plan has no phase for. */
    runs(phase: string): number;
    /**
     * How often a phase's `counts` named `name` so far in this plan run; 0 for a name nobody has counted. The plan's
     * memory for what the runs of phases cannot say (a fight lost, a task parked): a name a phase counts, kept by
     * the plan, never reset (a later count above an earlier one says "since").
     */
    count(name: string): number;
    /**
     * The previous phase run, or null before the first has ended. `code` and `endedBy` are its result's
     * (TaskResult.code, TaskResult.endedBy), absent where the result has none: branch on `code`, not on `reason`.
     */
    last: { phase: string; status: TaskStatus; reason: string; code?: string; endedBy?: string } | null;
    /** The player's `worldX`; 0 in a state with no player. */
    x: number;
    /** The player's `worldZ`; 0 in a state with no player. */
    z: number;
    /** The player's floor (`level`, 0 the surface); 0 in a state with no player. */
    floor: number;
    /**
     * Whether the player stands within `radius ?? tolerance ?? 0` tiles (Chebyshev, as walkTo counts them) of
     * (`x`, `z`) and, when `level` is given, on that floor: an `area` or an `at` param as tasks take them, so a phase
     * can ask `v.within(AREA)`. False in a state with no player.
     */
    within(spot: { x: number; z: number; radius?: number; tolerance?: number; level?: number }): boolean;
    /** Count in the pack plus worn, `item` as `inv` takes it; unlike `inv`, an unstrung bow (no Wield) is not counted. */
    held(item: string | RegExp): number;
    /** Count worn, `item` as `inv` takes it. */
    worn(item: string | RegExp): number;
    /**
     * Nearby NPCs of that name (a string is an exact name, case-insensitive), at most `within` tiles away by their
     * reported `distance` when given.
     */
    npcs(name: string | RegExp, within?: number): number;
    /** The NPCs of that name (as `npcs` takes it) that are attacking the bot now, close enough to hit it. */
    attackedBy(name: string | RegExp): number;
    /** Nearby locs of that name, as `npcs` counts them. */
    locs(name: string | RegExp, within?: number): number;
    /** Ground item piles of that name, as `npcs` counts them: piles, not the items stacked in them. */
    ground(item: string | RegExp, within?: number): number;
    /**
     * Whether `pattern` matches a line of a recent dialog page, a whole page with its lines joined by single spaces
     * (for text the client wraps across lines), the open dialog's text, or a game message (not player chat). With
     * `sinceTicks`, only pages and messages from at most that many ticks before `state.tick`; the open dialog is
     * always current, so it is not filtered.
     */
    said(pattern: RegExp, sinceTicks?: number): boolean;
    /** The previous phase run ended `done` and, when names are given, was one of them; throws on an unknown name. */
    lastDone(...names: string[]): boolean;
    /** The previous phase run ended `failed` or `stuck` and, when names are given, was one of them; throws as `lastDone`. */
    lastFailed(...names: string[]): boolean;
    /** The player's combat level; 0 in a state with no player. */
    combatLevel: number;
    /** Coins in the pack. */
    coins: number;
    /** Whether the quest tab shows the quest started (yellow); throws on an unknown id, as `quest` does. */
    questStarted(id: string): boolean;
    /**
     * Whether `pattern` matches the quest's journal text as last seen open in this plan run (its lines joined by
     * single spaces, so a phrase the journal wraps across lines matches); undefined before this plan run has seen it.
     * Throws on an unknown id, as `quest` does.
     */
    journalSays(id: string, pattern: RegExp): boolean | undefined;
    /**
     * Acting phase runs (of tasks without `observes`) that ended since the quest's journal was last seen open: 0 right
     * after a read; undefined before this plan run has seen it. Throws on an unknown id, as `quest` does.
     */
    journalAge(id: string): number | undefined;
    /**
     * The Slayer task as the game last said it in a state this plan run read (a master's assignment, the Enchanted
     * gem's report, the completion message), as `{ name, key, count, left }`: `key` is the name lower-cased, what a
     * phase compares (`v.slayer?.key === 'hill giants'`). `null` when it said there is no task (finished, or the gem
     * had none); `undefined` before it has said anything, so a plan that starts mid-task reads the gem first.
     * `left` is the number said, not counted down by kills: the completion message is what ends a task.
     */
    slayer: SlayerTask | null | undefined;
}

/** Pure: no I/O, no clock, no state of its own, so every phase choice re-derives from the states. */
export type Predicate = (v: PlanView) => boolean;
/**
 * What a `failed` or `stuck` run means: 'fail' ends the plan; 'continue' skips the phase at the next selection, so
 * another takes the turn; 'retry' leaves it eligible at once, and its failure stays out of the idle rail.
 */
export type OnFailDecision = 'fail' | 'continue' | 'retry';
/** A function decides from the run's result and the view of the selection that chose the phase. */
export type OnFail = OnFailDecision | ((r: TaskResult, v: PlanView) => OnFailDecision);

/** Any task, whatever its params and memory types: the runner only hands it to executeTask. */
type AnyTaskDef = TaskDef<TaskDef['params'], object>;

export interface Phase {
    /** Unique in the plan; the task's name unless given. */
    name: string;
    task: AnyTaskDef;
    /**
     * Raw params, parsed against the task's schema before the plan acts. A function computes them from the view at the
     * selection that chose the phase (`phase(fight, v => ({ target: spotOf(v).target }), ...)`), so one phase can serve
     * every task or skill instead of one declared phase each; its result is parsed by the task when the phase starts,
     * so a bad one ends that run `error`, and nothing checks it beforehand (the plan's lints see the phase as computed).
     */
    params: unknown;
    /**
     * Names to count once a run of this phase has ended (any status), for `PlanView.count`. Given the result and the view
     * of the selection that chose the phase; a throw ends the plan `error`.
     */
    counts?: (r: TaskResult, v: PlanView) => string[];
    /** Whether the phase may start; default always. */
    when?: Predicate;
    /** Ends the phase `done`, checked at every tick of it; a phase whose `until` holds is not started. */
    until?: Predicate;
    /** What a `failed` or `stuck` run means for the plan; default the plan's `defaults`, else 'fail'. */
    onFail?: OnFail;
    /**
     * Names the phase's `bank` run keeps in the pack (its `depositAllExcept`), for a phase whose `params` is a function: the kit run
     * reads them without a view, so it does not deposit them to make room. A static `depositAllExcept` needs no declaring.
     */
    keeps?: readonly string[];
    /**
     * Consecutive failures of this phase that fail the plan even under 'continue' or 'retry'. Default the plan's
     * `defaults`, else DEFAULT_MAX_FAILS.
     */
    maxFails?: number;
    /** Whether the runner settles after this phase's runs (see `PlanDef.settle`); default the plan's. */
    settle?: boolean;
    /**
     * Items this phase gets or makes (bought, spun, carved) that its params do not name, for the `assumed-items`
     * warning (lib/plan-warnings.ts): a bank phase that withdraws one is then not assumed to find it in the bank.
     * Documentation to the lint only; the runner does not read it.
     */
    obtains?: string[];
    /**
     * Items this phase withdraws or wields only when they are there, the plan doing without or using another in their
     * place (one bow of several, armour worn if held). The `assumed-items` warning asks for no declaration of them.
     * Documentation to the lint only; the runner does not read it.
     */
    optionalItems?: string[];
    /**
     * Item actions the phase's run does while it walks, at no cost in ticks (`cleaning()` and `brewing(pairs)` of the
     * herblore task, `stringing(...)` of the fletching task). Any task that walks takes them; a `bank` phase also
     * finishes what the walk was too short for before it opens the bank. Another task leaves the rest in the pack, so a
     * plan carrying on a `travel` keeps a phase that works them standing.
     */
    carry?: readonly HeldRecipe[];
}

/** A phase's optional fields, as `phase()` takes them. */
export type PhaseOptions = Partial<
    Pick<
        Phase,
        | 'name'
        | 'when'
        | 'until'
        | 'onFail'
        | 'maxFails'
        | 'settle'
        | 'obtains'
        | 'optionalItems'
        | 'counts'
        | 'keeps'
        | 'carry'
    >
>;

export const DEFAULT_MAX_FAILS = 3;
export const DEFAULT_MAX_IDLE_PHASES = 3;
/**
 * The same phase ending `done` this many times in a row, each leaving the world as it found it apart from coins, fails
 * the plan `stuck`: a phase that "succeeds" without effect (a buy into a full pack) changes Coins every pass, which the
 * idle rail reads as progress.
 */
export const DEFAULT_MAX_NO_PROGRESS_DONES = 8;
/**
 * Consecutive runs of `waits` phases, of any phase, each ended by its `until`, that fail the plan. Such a wait is outside the idle
 * rail, so this is its only bound: without it an `until` that flips back before every selection (an NPC pacing in and
 * out of range) would repeat forever in a plan with no `--until`. Deliberately generous: a real wait ends within a few.
 */
export const DEFAULT_MAX_WAITS = 50;
const PLAN_NAME = /^[a-z0-9-]+$/;
/** A registered symbol, so the brand doesn't depend on the plan and the CLI sharing one copy of this module. */
const PLAN_BRAND = Symbol.for('conductor.plan');

const PHASE_UNTIL = 'until met';
const PLAN_UNTIL = 'plan until met';

/** A phase's params as data: `{}` for a computed phase (a function of the view), whose params cannot be read before it runs. */
export const staticParams = (p: { params: unknown }): unknown =>
    typeof p.params === 'function' ? {} : (p.params ?? {});

/** A phase of `task`; `params` (or the function that computes them from the view) are type-checked against the task's schema input. */
export function phase<S extends z.ZodType, M extends object>(
    task: TaskDef<S, M>,
    params: z.input<S> | ((v: PlanView) => z.input<S>),
    opts: PhaseOptions = {},
): Phase {
    return { ...opts, name: opts.name ?? task.name, task, params };
}

/** An item a plan needs at its start: an exact name (case-insensitive) or a pattern, `count` of them (default 1). */
export interface PlanNeed {
    item: string | RegExp;
    count?: number;
    /** What the failure reason calls it; default the name, or the pattern's source. */
    label?: string;
    /** Only for `kit`: fetched when the bank holds it, skipped when the bank has none of it (the plan still starts). */
    optional?: boolean;
}

/** A `requires` entry to spread into it: the player's combat level is at least `n`. */
export const combatAtLeast = (n: number): Record<string, Predicate> => ({
    [`combat level ${n}+`]: v => v.combatLevel >= n,
});

/** A `requires` entry to spread into it: the base level of `skill` is at least `n` (`Smithing 30+`). */
export const levelAtLeast = (skill: string, n: number): Record<string, Predicate> => ({
    [`${skill.charAt(0).toUpperCase()}${skill.slice(1)} ${n}+`]: v => v.level(skill) >= n,
});

export interface PlanDef {
    name: string;
    description?: string;
    phases: Phase[];
    /** Ends the whole plan `done`. Without it a plan runs until a stop or a failure. */
    until?: Predicate;
    /**
     * Where the plan is on the way to its goal, as a short string or number, read at every selection and logged on the
     * `select` event as `progress`. `watchdog.ts` treats a signature it has not seen before as progress and flags a plan
     * whose phases repeat without one (a quest plan returns its stage, so fishing XP cannot pass for a step). Without it
     * the watchdog falls back on the `until`'s reads (`planReads`). Pure, like a `when`.
     */
    progress?: (v: PlanView) => string | number;
    /**
     * What the plan needs throughout, each keyed by what it needs (`'combat level 5+'`): checked
     * before every phase choice, and one that does not hold ends the plan `failed` with
     * `plan requires <key>`. A `when` on every phase would refuse the same, but as `no phase applies`.
     */
    requires?: Record<string, Predicate>;
    /** `onFail` and `maxFails` for every phase that sets none of its own. */
    defaults?: Pick<Phase, 'onFail' | 'maxFails'>;
    /**
     * Whether, after a phase run the plan goes on from, the runner reads ticks (at most PHASE_SETTLE_READS) until
     * two states in a row have the same idleSignature before it selects again: a task can end before the move or
     * pickup it caused is published. The first read is compared with the run's end state, so a boundary costs 1 to
     * PHASE_SETTLE_READS (5) ticks. HP is not part of the comparison, so a fight that changes only HP settles at
     * once. Default true. A phase's own `settle` overrides it after that phase's runs.
     */
    settle?: boolean;
    /**
     * Items the plan expects held when it starts and does not fetch itself (pack plus worn). Checked once, before any
     * phase: a short one ends the plan `failed` with `plan needs 1 Pot (held 0), 12 Nails (held 0)`. Not `requires`,
     * as the plan consumes them. `needsUnless` is the restart gate: when it holds at the start (the quest already
     * started: a resumed plan has used some needs up), the needs are not checked.
     */
    needs?: PlanNeed[];
    needsUnless?: Predicate;
    /**
     * Items the plan expects to find in the bank (gear a `bank` phase withdraws that no earlier phase obtains), counted
     * over the pack, what is worn and the bank. The bank is not known until a phase has opened it, so this is checked at
     * the first loop after it has been seen open (the plan's first bank phase), before any later phase is chosen: a
     * short one ends the plan `failed` with `plan needs 1 Rune scimitar (held 0, bank 0)`. Named here, `assumed-items`
     * (lib/plan-warnings.ts) takes the item as declared. `needsUnless` skips this check too. A plan that never opens
     * the bank is never checked. The bank record is the last list seen open, so items withdrawn in the last open tick
     * count in both held and bank: a count-based need (Coins 1600, food) can pass when slightly short; a single-item
     * need is exact.
     */
    bankNeeds?: PlanNeed[];
    /**
     * The tools and coins the plan's tasks need and no phase fetches (an axe, a knife, 200 Coins), held pack plus worn.
     * Resolved before `needs` and the first phase: when one is held short of its count, the runner runs a `bank` task
     * (nearest bank) that withdraws what is missing, depositing other pack items (never a kit item, a `needs` item or a phase's `depositAllExcept` name) to
     * make room; a plan whose bank lacks it ends `failed` with `plan kit: <why>`. Nothing is run when the kit is held.
     * A `bank` phase's `depositAllExcept` keeps the kit items in the pack implicitly. Declare it for every tool the
     * phases' tasks refuse to start without (plan-lint warns `kit-assumed` where none is declared).
     */
    kit?: PlanNeed[];
    /**
     * The training method it runs: a method id of wiki/world/methods.ts, whose record lists this plan in its `plans`
     * (conductor/test/plans.test.ts checks both ways). `stats.ts --methods` sets its runs beside the method's floor.
     * Named only when the plan's whole run IS that method's cycle: a plan that does more (smelts or smiths what it
     * mines) names none, as its whole-run XP/hr measures another activity.
     */
    method?: string;
    /**
     * The skill (display name, e.g. 'Prayer') the plan's goal trains, which the run watchdog's `lowrate` signal holds to
     * the `method`'s measured XP/h for that skill. Default the method's own skill: name it when the goal is another
     * skill of a method that trains several (baby blue dragons are an `attack` method; prayer-99 is Prayer).
     */
    rateSkill?: string;
}

/** A plan result's `params`: each phase's task and params. */
export interface PlanParams {
    plan: string;
    phases: { phase: string; task: string; params: unknown }[];
}

/** A phase with its params parsed against its task's schema. */
interface ParsedPhase {
    phase: Phase;
    result: ReturnType<AnyTaskDef['params']['safeParse']>;
}
/** What a computed phase's params parse to before it runs: nothing to check, shown as this word. */
const COMPUTED = { success: true, data: 'computed' } as ReturnType<AnyTaskDef['params']['safeParse']>;

/** An idle run's record, for the idle rail. */
interface IdleRun {
    name: string;
    status: TaskStatus;
    reason: string;
}

/**
 * The idle rail's verdict, or null to carry on. The plan ends once `maxIdle` phase runs in a row were
 * idle, or when a phase just ended done at once in the state it started in (`instantRepeat`). It ends
 * `done` if every idle run ended done (the phases ran out of work), `failed` if any failed or stuck.
 */
function idleEnd(
    idle: IdleRun[],
    maxIdle: number,
    instantRepeat: boolean,
    hasUntil: boolean,
): { status: 'done' | 'failed'; reason: string } | null {
    const last = idle.at(-1);
    if (last === undefined) return null;
    const allDone = idle.every(r => r.status === 'done');
    if (idle.length < maxIdle && !(instantRepeat && allDone)) return null;
    if (allDone) {
        const names = [...new Set(idle.map(r => r.name))].join(', ');
        return {
            status: 'done',
            reason: `nothing left to do: ${names} done (${last.reason})${hasUntil ? '; plan until not met' : ''}`,
        };
    }
    return {
        status: 'failed',
        reason: `phases make no progress (no XP, and each ended where it started or in a state seen since): ${idle.map(r => r.name).join(', ')}`,
    };
}

/** Each phase's params parsed against its task's schema, in plan order: the one parse a plan run reads. */
function parsePhases(def: PlanDef): ParsedPhase[] {
    return def.phases.map(p => ({
        phase: p,
        result: typeof p.params === 'function' ? COMPUTED : p.task.params.safeParse(p.params ?? {}),
    }));
}

/**
 * Why each phase whose params do not parse against its task's schema, or hold a top-level key it does not
 * take, is refused, in plan order.
 */
export function invalidParams(def: PlanDef, parsed: ParsedPhase[] = parsePhases(def)): string[] {
    return parsed.flatMap(({ phase: p, result: r }) => {
        if (!r.success)
            return [
                `phase "${p.name}" has invalid params: ${r.error.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`,
            ];
        const unknown = typeof p.params === 'function' ? null : unknownParamsReason(p.task, p.params ?? {});
        return unknown ? [`phase "${p.name}" has ${unknown}`] : [];
    });
}

/** A plan result's params from its parsed phases. */
function paramsOf(def: PlanDef, parsed: ParsedPhase[]): PlanParams {
    return {
        plan: def.name,
        phases: parsed.map(({ phase: p, result: r }) => ({
            phase: p.name,
            task: p.task.name,
            params: r.success ? r.data : p.params,
        })),
    };
}

/**
 * The params a plan result carries, parsed against each task's schema (raw where they don't parse),
 * so the plan keys one stats variant whether it ran, failed its params check or was never run.
 */
export function planParams(def: PlanDef): PlanParams {
    return paramsOf(def, parsePhases(def));
}

/** Checks the plan's shape and brands it, so the CLI can tell a plan module's default export. */
export function definePlan(def: PlanDef): PlanDef {
    if (!PLAN_NAME.test(def.name)) throw new Error(`plan name "${def.name}" must match ${PLAN_NAME}`);
    if (!def.phases.length) throw new Error(`plan "${def.name}" has no phases`);
    const names = def.phases.map(p => p.name);
    const dups = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
    if (dups.length)
        throw new Error(
            `plan "${def.name}": phase name(s) used twice: ${dups.join(', ')}; give a repeated task a distinct \`name\``,
        );
    return Object.defineProperty({ ...def }, PLAN_BRAND, { value: true });
}

export function isPlan(x: unknown): x is PlanDef {
    return typeof x === 'object' && x !== null && (x as Record<symbol, unknown>)[PLAN_BRAND] === true;
}

/** What one phase run is given: its own driver, log and recording. */
export interface PhaseRun {
    driver: Driver;
    sinks: Sinks;
    runId: string;
    logFile: string;
    /** Called once the run has its result (closing its driver and recording). */
    close?(): void | Promise<void>;
}

export interface RunPlanOptions {
    botName: string;
    runId: string;
    /** The plan's own log, reported in the result. */
    logFile: string;
    /** The plan's own log, console and screenshots; each phase run has its own (`newPhaseRun`). */
    sinks: Sinks;
    /** The plan's `--until`: `minutes:` counts from the plan's start, `xp:` from its starting XP. */
    stops: StopCondition[];
    /** Wall-clock milliseconds for durations and `minutes:` stops, also given to each phase run. Default game ticks × TICK_MS. */
    now?: () => number;
    /** The engine's tick length (lib/tick-rate.ts), possibly still measuring: logged and passed to each phase run. */
    tickRate?: TickRateSource;
    pathfinder?: Pathfinder;
    /** Reads the world between phases. */
    state(): BotWorldState;
    /** Resolves with the next published state; the plan reads a few after it ends done, for late reward XP. */
    nextTick?(): Promise<BotWorldState>;
    /**
     * A new phase run; `index` counts the plan's phase runs from 0. `inputs.bank` is the bank record it starts with
     * (ExecuteOptions.bank), for the run's recorded inputs.
     */
    newPhaseRun(phase: Phase, index: number, inputs?: { bank?: Record<string, number> }): PhaseRun;
    /** Phases in a row that change nothing before the plan fails. Default DEFAULT_MAX_IDLE_PHASES. */
    maxIdlePhases?: number;
    /** The same phase ending done this many times in a row with no progress (see DEFAULT_MAX_NO_PROGRESS_DONES). */
    maxNoProgressDones?: number;
    /** Consecutive `until`-ended wait runs, of any phase, that fail the plan; default DEFAULT_MAX_WAITS. */
    maxWaits?: number;
    /**
     * Called once, before the plan acts, with a function that adds up the plan so far as a result
     * ending `error` with `reason`, the phase run in progress counted as one that ended so: for a
     * plan killed from outside, which never returns its own. The function emits nothing.
     */
    onKillable?(killed: (reason: string) => PlanResult): void;
}

/** One phase's runs in a plan, added up. */
export interface PhaseSummary {
    phase: string;
    task: string;
    runs: number;
    statuses: Partial<Record<TaskStatus, number>>;
    durationMs: number;
    /** Game ticks its runs took (the wall-clock `durationMs` stretches over a VM suspend; this does not). */
    ticks: number;
    /** `ticks` by what they were spent on (lib/time-share.ts). */
    timeShare: TimeShare;
    xpGained: Record<string, number>;
    lastReason: string | null;
}

/** One phase run, pointing at its log. */
export interface PhaseRunRef {
    phase: string;
    runId: string;
    logFile: string;
    status: TaskStatus;
    reason: string;
    /** The phase's own RESULT warnings (a task's advice, e.g. loot left for a full pack), absent when it had none. */
    warnings?: string[];
}

/**
 * A plan's result, read like any task's: `stepRuns` and `lastStep` are by phase, the totals run from
 * the plan's first state to its last. Apart from `screenshots` (one per phase run that did not end
 * `done`), its size grows with the plan's phases, not with its runs.
 */
export interface PlanResult extends TaskResult {
    /** One entry per phase, in plan order, run or not. */
    phases: PhaseSummary[];
    /**
     * The bank's change over the plan: as last seen open, less as first seen open (it changes only
     * while open, so that is the bank the plan started with). Absent when the plan never saw it open.
     */
    bankDelta?: Record<string, number>;
    /** The last RECENT_RUNS phase runs, oldest first. */
    recent: PhaseRunRef[];
    /** Where the plan's game ticks went: work, travel, bank, idle (lib/time-share.ts). */
    timeShare?: TimeShareResult;
    /** A plan naming a training `method`: its XP/h against the method's floor, when it fell short (lib/floor-check.ts). */
    floorCheck?: FloorResult;
    /** The plan's own prep end that ended it (PlanEndCode); absent on any other end, a phase run's included. */
    code?: PlanEndCode;
}

/**
 * The codes a plan's own ends carry on PlanResult.code, each a prep gap rather than a phase's failure:
 * `plan-requires` a `requires` predicate is false; `plan-needs` the start is short of `needs` or the bank of
 * `bankNeeds`; `plan-kit` the bank run fetching `kit` did not end done.
 */
export type PlanEndCode = 'plan-requires' | 'plan-needs' | 'plan-kit';

type End = { status: TaskStatus; reason: string };

/** A plan predicate threw: the plan ends `error` with this message. */
class PredicateError extends Error {
    override name = 'PredicateError';
}

const totalXp = (s: BotWorldState) => s.skills.reduce((n, k) => n + k.experience, 0);

export async function runPlan(def: PlanDef, opts: RunPlanOptions): Promise<PlanResult> {
    const { botName, stops } = opts;
    const maxIdlePhases = opts.maxIdlePhases ?? DEFAULT_MAX_IDLE_PHASES;
    const maxNoProgressDones = opts.maxNoProgressDones ?? DEFAULT_MAX_NO_PROGRESS_DONES;
    const maxWaits = opts.maxWaits ?? DEFAULT_MAX_WAITS;
    const parsed = parsePhases(def);
    const run = new PlanRun(def, opts, paramsOf(def, parsed));
    const { emit, say, first, now, startedAt, entries, rateLog, params, respawnsBefore } = run;
    const { xpBefore } = run.ledger;

    const view = (s: BotWorldState): PlanView => viewOf(run, s);

    /** Evaluates a plan predicate (or onFail); a throw becomes a PredicateError naming its owner. */
    const ask = <T>(owner: Phase | null, what: string, f: () => T): T => {
        try {
            return f();
        } catch (e) {
            throw new PredicateError(`${owner ? `phase "${owner.name}"` : 'plan'} ${what} threw: ${errMessage(e)}`);
        }
    };

    opts.onKillable?.(reason => killedResult(run, reason));

    emit({
        type: 'start',
        plan: def.name,
        bot: botName,
        ...(def.method && { method: def.method }),
        ...(def.method && def.rateSkill && { rateSkill: def.rateSkill }),
        ...tickRateFields(opts.tickRate?.get()),
        phases: params.phases,
        requires: Object.keys(def.requires ?? {}),
        ...(def.needs?.length ? { needs: def.needs.map(needLabel) } : {}),
        ...(def.bankNeeds?.length ? { bankNeeds: def.bankNeeds.map(needLabel) } : {}),
        ...(def.kit?.length ? { kit: def.kit.map(needLabel) } : {}),
        stops,
    });
    rateLog.started();
    say(
        `start: ${def.phases.map(p => p.name).join(', ')}${stops.length ? ` until ${stops.map(describeStop).join(' | ')}` : ''}`,
    );

    // Rails before acting: a typo fails the plan now, not after an hour of its first phase.
    const invalid = invalidParams(def, parsed);
    if (invalid.length) return finish(run, 'error', invalid[0]!);
    try {
        validateStops(stops, first);
    } catch (e) {
        return finish(run, 'error', errMessage(e));
    }

    // The kit before the needs: a tool left in the bank is fetched, so neither the needs nor a phase's preflight refuse it.
    const kit = await fetchKit(run);
    if ('end' in kit) return kit.end;
    const { started } = kit;

    /** `bankNeeds` not yet checked: they wait for the first sight of the open bank. */
    let bankNeedsPending = !!def.bankNeeds?.length;
    // `needs` are start-only (a resumed plan has used some up); `needsUnless` also cancels the later bankNeeds check.
    if (def.needs?.length || def.bankNeeds?.length) {
        try {
            const fv = view(started);
            const resumed = def.needsUnless ? ask(null, 'needsUnless', () => def.needsUnless!(fv)) : false;
            if (resumed) bankNeedsPending = false;
            const short = resumed || !def.needs?.length ? [] : shortNeeds(started, def.needs);
            if (short.length) return finish(run, 'failed', `plan needs ${short.join(', ')}`, 'plan-needs');
        } catch (e) {
            if (e instanceof PredicateError) return finish(run, 'error', e.message);
            throw e;
        }
    }

    /** Consecutive failures per phase, cleared when it ends `done`. */
    const fails = new Map<string, number>();
    /**
     * The reason of each phase's last preflight refusal, cleared by its next run of any other end: a second refusal with
     * the same reason fails the plan (see PREFLIGHT_REASON), whatever `onFail` and `maxFails` say.
     */
    const refused = new Map<string, string>();
    /** The phase of each consecutive `until`-ended wait run, of any phase; cleared by any other run. */
    let waitRun: string[] = [];
    /** The phase of each consecutive `TaskDef.observes` run, of any phase; cleared by any acting run. */
    let lookRun: string[] = [];
    /** The phase that just failed with 'continue', skipped by the next selection. */
    let skip: string | null = null;
    /** The phases of the current run of idle phases, in order. */
    let idle: IdleRun[] = [];
    /**
     * The phase selected back to back, ending done with no progress, and how many times so far. A failed or retried run
     * resets it; an until-ended wait and a look leave it as it is (like the idle rail).
     */
    let noProgress: { name: string; n: number } | null = null;
    /** The previous phase run's name when it ended done, else null. */
    let prevDone: string | null = null;
    /**
     * End states (idleSignature) of the phase runs since XP last rose. A run that ends in one of them,
     * or where it started, is idle: that catches phases that undo each other (deposit then withdraw,
     * walk there then back), each changing the state but the plan going nowhere.
     */
    const endsSinceXp = new Set<string>();
    let xpMark = totalXp(first);
    /** The phase whose run is in progress, named when the run throws. */
    let running: Phase | null = null;
    const planUntil = def.until;

    try {
        for (;;) {
            const s = observe(run, opts.state());
            rateLog.note();
            const selectedAt = now();
            // A respawn no phase reported (between two phase runs): the plan's inventory and position
            // assumptions died with the bot, so the runner must look, not carry on.
            const respawns = (s.player?.respawnCount ?? 0) - respawnsBefore;
            const { last } = run;
            if (respawns > 0)
                return finish(
                    run,
                    'failed',
                    `died between phases (${respawns} respawn${respawns === 1 ? '' : 's'} since the plan started)${last ? `; last: ${last.phase} ${last.status}: ${last.reason}` : ''}`,
                );
            const stop = checkStops(stops, s, xpBefore, selectedAt - startedAt, run.planTicks);
            if (stop) return finish(run, 'done', stop);
            const v = view(s);
            // No fight to wait out here: no phase is running, and none is started.
            const planReads: Reads = {};
            if (planUntil && ask(null, 'until', () => planUntil(recordReads(v, planReads))))
                return finish(run, 'done', PLAN_UNTIL);
            for (const [need, holds] of Object.entries(def.requires ?? {}))
                if (!ask(null, `requires "${need}"`, () => holds(v)))
                    return finish(run, 'failed', `plan requires ${need}`, 'plan-requires');
            const banked = bankNeedsPending ? run.bankSeen.counts() : null;
            if (banked) {
                bankNeedsPending = false;
                const short = shortBankNeeds(s, banked, def.bankNeeds ?? []);
                if (short.length) return finish(run, 'failed', `plan needs ${short.join(', ')}`, 'plan-needs');
            }

            /** What each phase's predicates answered, in plan order up to the one chosen, and what they read. */
            const checks: Record<string, string> = {};
            const reads: Record<string, Reads> = {};
            const answer = (p: Phase): string => {
                const { when, until } = p;
                if (p.name === skip) return 'skipped: failed last';
                const read: Reads = {};
                const rv = recordReads(v, read);
                try {
                    if (when && !ask(p, 'when', () => when(rv))) return 'when false';
                    if (until && ask(p, 'until', () => until(rv))) return 'until holds';
                    return 'chosen';
                } finally {
                    if (Object.keys(read).length) reads[p.name] = read;
                }
            };
            let entry: (typeof entries)[number] | undefined;
            for (const e of entries) {
                checks[e.phase.name] = answer(e.phase);
                if (checks[e.phase.name] === 'chosen') {
                    entry = e;
                    break;
                }
            }
            const observes = entry?.phase.task.observes === true;
            // A look between an acting run and the next leaves that run's skip for the next acting selection.
            if (!observes) skip = null;
            // A throwing progress is the watchdog's signal lost, not the plan's problem: logged as null.
            let progress: string | number | null = null;
            let progressError: string | undefined;
            if (def.progress)
                try {
                    progress = def.progress(v);
                } catch (e) {
                    progressError = errMessage(e);
                }
            emit({
                type: 'select',
                phase: entry?.phase.name ?? null,
                checks,
                reads,
                ...(planUntil && { planReads }),
                ...(def.progress && { progress }),
                ...(progressError !== undefined && { progressError }),
                last,
                inventory: inventoryCounts(s),
                free: v.free,
                bank: bankRecord(run),
            });
            if (!entry)
                return finish(
                    run,
                    'failed',
                    `no phase applies${last ? ` (last: ${last.phase} ${last.status}: ${last.reason})` : ''}`,
                );
            const { phase: chosen, summary } = entry;
            const signature = idleSignature(s);

            // Set by the external stop, which must not throw: a throw would end the phase as the
            // engine's generic error rather than the plan's, which names the predicate.
            const ext: { planEnd: End | null; error: string | null; phaseUntil: boolean } = {
                planEnd: null,
                error: null,
                phaseUntil: false,
            };
            /**
             * The phase's latest clock read. The engine reads the clock at the top of each check and
             * then calls externalStop, which uses that read rather than one of its own. The CLI's clock
             * reads through the phase's driver, so its recording holds every read, and the replay's
             * externalStop reads none: an extra read here would put the replay out of step with it.
             */
            let checkedAt = startedAt;
            const phaseNow = () => (checkedAt = now());
            const externalStop = (state: BotWorldState): string | null => {
                const st = observe(run, state);
                const planStop = checkStops(stops, st, xpBefore, checkedAt - startedAt, run.planTicks);
                if (planStop) {
                    ext.planEnd = { status: 'done', reason: planStop };
                    return planStop;
                }
                try {
                    const pv = view(st);
                    const phaseUntil = chosen.until;
                    const planHolds = !!planUntil && ask(null, 'until', () => planUntil(pv));
                    const phaseHolds = !planHolds && !!phaseUntil && ask(chosen, 'until', () => phaseUntil(pv));
                    if (!planHolds && !phaseHolds) return null;
                    if (!planHolds) {
                        ext.phaseUntil = true;
                        return PHASE_UNTIL;
                    }
                    ext.planEnd = { status: 'done', reason: PLAN_UNTIL };
                    return PLAN_UNTIL;
                } catch (e) {
                    ext.error = errMessage(e);
                    return ext.error;
                }
            };

            const index = run.loops++;
            say(`phase ${index + 1}: ${chosen.name}`);
            running = chosen;
            run.holdsDialog = false;
            // The bank as last seen open, for the phase's walks to plan a detour on (ExecuteOptions.bank).
            const bank = bankRecord(run) ?? undefined;
            const phaseRun = opts.newPhaseRun(chosen, index, bank && { bank });
            // Names the phase's own log while it runs; phase-end alone would leave a live viewer guessing.
            emit({
                type: 'phase-start',
                phase: chosen.name,
                index,
                runId: phaseRun.runId,
                logFile: phaseRun.logFile,
                ...phaseStartAt(s),
            });
            const flight = {
                phase: chosen.name,
                run: phaseRun,
                startedAt: selectedAt,
                startTick: s.tick,
                xpAtStart: Object.fromEntries(s.skills.map(k => [k.name, k.experience])),
                result: null as TaskResult | null,
            };
            run.inFlight = flight;
            let result: TaskResult;
            run.journalChanged = false;
            try {
                result = await executeTask(
                    chosen.task,
                    phaseOptions(run, phaseRun, keepKit(def, chosen, s, v), bank, {
                        externalStop,
                        // One clock for the plan's stops and the phase's watchdog and durations.
                        now: phaseNow,
                        ...(chosen.carry && { carry: chosen.carry }),
                    }),
                );
                flight.result = result;
                run.holdsDialog = result.holdsDialog === true;
            } finally {
                await closeRun(run, chosen.name, phaseRun);
            }
            running = null;
            /** What the run read changed a journal: progress the idle signature does not see. */
            const journalMoved = run.journalChanged;
            // Aged before the settle, so a journal still open in the settle's reads is a sight after the run.
            if (!observes) run.journalSeen.aged();

            tally(
                summary,
                run.recent,
                {
                    phase: chosen.name,
                    runId: phaseRun.runId,
                    logFile: phaseRun.logFile,
                    status: result.status,
                    reason: result.reason,
                    ...(result.warnings && result.warnings.length > 0 && { warnings: result.warnings }),
                },
                result.durationMs,
                result.xpGained,
                phaseEndTick(run, s.tick) - s.tick,
            );
            run.inFlight = null;
            run.screenshots.push(...result.screenshots);
            run.lastPhase = chosen.name;
            if (!observes)
                run.last = {
                    phase: chosen.name,
                    status: result.status,
                    reason: result.reason,
                    ...(result.code !== undefined && { code: result.code }),
                    ...(result.endedBy !== undefined && { endedBy: result.endedBy }),
                };
            const counted = chosen.counts;
            if (counted)
                for (const name of ask(chosen, 'counts', () => counted(result, v)))
                    run.counted.set(name, run.count(name) + 1);
            const phaseEnd = (onFail?: OnFailDecision) =>
                emitPhaseEnd(run, chosen.name, phaseRun, result, s.tick, onFail);
            // onFail is consulted only for a failed or stuck run the plan can go on from (see the exits below).
            const consult =
                result.status !== 'done' &&
                result.status !== 'error' &&
                !ext.error &&
                !ext.planEnd &&
                result.endedBy !== DEATH_GUARD;
            let decision: OnFailDecision | undefined;
            if (consult) {
                const onFail = chosen.onFail ?? def.defaults?.onFail ?? 'fail';
                try {
                    const d = typeof onFail === 'function' ? ask(chosen, 'onFail', () => onFail(result, v)) : onFail;
                    decision = d === 'continue' || d === 'retry' ? d : 'fail';
                } catch (e) {
                    // A throwing onFail ends the plan in error; the run still ended, so its end is logged first.
                    phaseEnd();
                    throw e;
                }
            }
            phaseEnd(decision);

            if (ext.error) return finish(run, 'error', ext.error);
            if (result.status === 'error') return finish(run, 'error', `${chosen.name}: ${result.reason}`);
            // A death ends the plan whatever onFail says: the runner has to see what happened.
            if (result.endedBy === DEATH_GUARD)
                // the engine's reason is `<guard>: <why>`; the phase name already says who died
                return finish(run, 'failed', `${chosen.name}: ${result.reason.replace(`${DEATH_GUARD}: `, '')}`);
            if (ext.planEnd)
                // The plan is ending: a phase that did not end done (a guard failing the settle, or any other failure on
                // that tick) fails the plan, and onFail is not consulted.
                return result.status === 'done'
                    ? finish(run, ext.planEnd.status, ext.planEnd.reason)
                    : finish(run, result.status, `${chosen.name}: ${result.reason}`);
            const refusal = result.status === 'failed' && result.reason.startsWith(PREFLIGHT_REASON);
            if (refusal) {
                // The same refusal again changes nothing a retry or another phase could have fixed: end it now.
                if (refused.get(chosen.name) === result.reason)
                    return finish(
                        run,
                        'failed',
                        `${chosen.name} refused at preflight twice in a row: ${result.reason.slice(PREFLIGHT_REASON.length)}`,
                    );
                refused.set(chosen.name, result.reason);
            } else refused.delete(chosen.name);
            if (result.status === 'done') {
                fails.delete(chosen.name);
            } else {
                const n = (fails.get(chosen.name) ?? 0) + 1;
                fails.set(chosen.name, n);
                if (decision === 'fail' || decision === undefined)
                    return finish(run, result.status, `${chosen.name}: ${result.reason}`);
                if (n >= (chosen.maxFails ?? def.defaults?.maxFails ?? DEFAULT_MAX_FAILS))
                    return finish(run, 'failed', `${chosen.name} failed ${n} times in a row: ${result.reason}`);
                // A look leaves the skip as the acting run before it set it (TaskDef.observes).
                if (decision === 'continue' && !observes) skip = chosen.name;
            }

            // Settled before the retry's early return too: every selection reads a world that stopped changing.
            const after = await settlePhase(run, chosen, stateOrNull(run));
            // A look is outside the idle rail, the maxWaits count and the XP mark: the acting runs around it are judged as
            // if it had not run. A journal it saw change is progress, though, which the idle signature cannot see.
            // Looks are bounded on their own, by maxIdlePhases: one whose `when` still holds after it ended done would
            // otherwise be chosen again forever. A changed journal does not exempt a look from this count.
            if (observes) {
                if (journalMoved) idle = [];
                lookRun = [...lookRun, chosen.name];
                if (lookRun.length >= maxIdlePhases) {
                    const names = [...new Set(lookRun)];
                    return finish(
                        run,
                        'failed',
                        names.length === 1
                            ? `${names[0]} looked ${lookRun.length} times in a row with no acting run between`
                            : `looked ${lookRun.length} times in a row across ${names.join(', ')} with no acting run between`,
                    );
                }
                continue;
            }
            lookRun = [];
            if (after && totalXp(after) > xpMark) {
                xpMark = totalXp(after);
                endsSinceXp.clear();
            }
            // A retried failure is bounded by maxFails, not the idle rail: retrying in an unchanged state is its point.
            // A wait its phase's `until` ended (TaskDef.waits) is left out too: what it waited on (an NPC moving) can be
            // outside the idle signature. The idle run built up so far is kept as it is: neither extends nor resets it.
            const waited = chosen.task.waits === true && ext.phaseUntil && result.status === 'done';
            // Bounded by maxWaits instead: consecutive such runs of any phase (alternating wait phases would
            // otherwise never reach it), reset by any run that is not one.
            waitRun = waited ? [...waitRun, chosen.name] : [];
            if (waitRun.length >= maxWaits) {
                const names = [...new Set(waitRun)];
                return finish(
                    run,
                    'failed',
                    names.length === 1
                        ? `${names[0]} waited ${waitRun.length} times in a row with its until met each time`
                        : `waited ${waitRun.length} times in a row across ${names.join(', ')} with their untils met each time`,
                );
            }
            if (decision === 'retry') noProgress = null;
            if (decision === 'retry' || waited) {
                prevDone = null;
                continue;
            }
            if (result.status === 'done' && after && stableSignature(after) === stableSignature(s)) {
                const n: number = noProgress?.name === chosen.name ? noProgress.n + 1 : 1;
                noProgress = { name: chosen.name, n };
                if (n >= maxNoProgressDones)
                    return finish(
                        run,
                        'stuck',
                        `${chosen.name} ended done ${n} times in a row with no progress (last: ${result.reason})`,
                    );
            } else noProgress = null;
            const end = after && idleSignature(after);
            const isIdle = end !== null && (end === signature || endsSinceXp.has(end));
            if (end !== null) endsSinceXp.add(end);
            idle = isIdle ? [...idle, { name: chosen.name, status: result.status, reason: result.reason }] : [];
            // A phase that ended done, in the state it started in, right after it ended done: chosen again
            // and finished at once, it has nothing left to do. No need to wait out the full rail.
            const instantRepeat = result.status === 'done' && end === signature && prevDone === chosen.name;
            prevDone = result.status === 'done' ? chosen.name : null;
            const ended = idleEnd(idle, maxIdlePhases, instantRepeat, planUntil !== undefined);
            if (ended) return finish(run, ended.status, ended.reason);
        }
    } catch (e) {
        if (e instanceof PredicateError) return finish(run, 'error', e.message);
        emit({ type: 'exception', message: errMessage(e), stack: e instanceof Error ? e.stack : undefined });
        if (running) return finish(run, 'error', `phase "${running.name}" threw: ${errMessage(e)}`);
        return finish(run, 'error', `plan threw: ${errMessage(e)}`);
    }
}
