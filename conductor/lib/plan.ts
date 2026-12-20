// A plan composes catalog tasks: an ordered list of phases, each a whole executeTask run, chosen
// from the world state every time one ends (design: conductor/docs/plans.md). Choosing from state
// rather than from a position in a list is what lets a plan resume on any inventory.
//
// The runner does with phases what the engine does with steps: the first phase whose `when` holds
// runs; it ends early through an external stop (the plan's stops, the plan's `until`, the phase's
// `until`); its outcome either loops back to selection or ends the plan. Every phase run gets its
// own driver, log and recording from `newPhaseRun`, so each replays like a task run.
import type { z } from 'zod/v4';
import { type BotWorldState, isPlayerChat } from '../../sdk/types';
import type { Pathfinder } from '../actions/paths';
import type { Driver } from '../core/interpret';
// The one task the engine runs itself: the plan's `kit` is fetched by a `bank` run (see resolveKit).
import bankTask from '../tasks/bank';
import { bankMemory, watchBank } from './bank-memory';
import { type JournalMemory, journalMemory } from './journal-memory';
import { type SlayerTask, slayerMemory } from './slayer';
import { unknownParamsReason } from './param-keys';
import { type ExecuteOptions, executeTask, inventoryCounts, progressSignature } from './engine';
import { guardLabel } from './interrupts';
import { type QuestProgress, QUESTS, questProgress } from './quests';
import { tickRateFields, type TickRateSource } from './tick-rate';
import { checkStops, describeStop, type StopCondition, validateStops } from './stop';
import type { Sinks, TaskDef, TaskResult, TaskStatus } from './task';
import { countItems, errMessage, exactName, findSkill, INVENTORY_SLOTS, TICK_MS, xpGainedSince } from './util';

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
    /** Count in the pack plus worn, `item` as `inv` takes it. */
    held(item: string | RegExp): number;
    /** Count worn, `item` as `inv` takes it. */
    worn(item: string | RegExp): number;
    /**
     * Nearby NPCs of that name (a string is an exact name, case-insensitive), at most `within` tiles away by their
     * reported `distance` when given.
     */
    npcs(name: string | RegExp, within?: number): number;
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
export type OnFail = OnFailDecision | ((r: TaskResult) => OnFailDecision);

/** Any task, whatever its params and memory types: the runner only hands it to executeTask. */
type AnyTaskDef = TaskDef<TaskDef['params'], object>;

export interface Phase {
    /** Unique in the plan; the task's name unless given. */
    name: string;
    task: AnyTaskDef;
    /** Raw params, parsed against the task's schema before the plan acts. */
    params: unknown;
    /** Whether the phase may start; default always. */
    when?: Predicate;
    /** Ends the phase `done`, checked at every tick of it; a phase whose `until` holds is not started. */
    until?: Predicate;
    /** What a `failed` or `stuck` run means for the plan; default the plan's `defaults`, else 'fail'. */
    onFail?: OnFail;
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
}

/** A phase's optional fields, as `phase()` takes them. */
export type PhaseOptions = Partial<
    Pick<Phase, 'name' | 'when' | 'until' | 'onFail' | 'maxFails' | 'settle' | 'obtains'>
>;

export const DEFAULT_MAX_FAILS = 3;
export const DEFAULT_MAX_IDLE_PHASES = 3;
/**
 * Consecutive runs of `waits` phases, of any phase, each ended by its `until`, that fail the plan. Such a wait is outside the idle
 * rail, so this is its only bound: without it an `until` that flips back before every selection (an NPC pacing in and
 * out of range) would repeat forever in a plan with no `--until`. Deliberately generous: a real wait ends within a few.
 */
export const DEFAULT_MAX_WAITS = 50;
/** Phase runs `PlanResult.recent` keeps. */
const RECENT_RUNS = 3;
const PLAN_NAME = /^[a-z0-9-]+$/;
/** A registered symbol, so the brand doesn't depend on the plan and the CLI sharing one copy of this module. */
const PLAN_BRAND = Symbol.for('conductor.plan');

const PHASE_UNTIL = 'until met';
const PLAN_UNTIL = 'plan until met';
/** The name of the bank run that resolves `PlanDef.kit`, in the plan's events. */
const KIT_PHASE = 'kit';
/** States a plan that ended done reads on for XP the client publishes a state late (a quest reward lump), see `settleXp`. */
export const PLAN_SETTLE_TICKS = 4;
/** Most states the runner reads after a phase run waiting for two in a row with one idleSignature, see `PlanDef.settle`. */
export const PHASE_SETTLE_READS = 5;

/** A phase of `task`; `params` are type-checked against the task's schema input. */
export function phase<S extends z.ZodType, M extends object>(
    task: TaskDef<S, M>,
    params: z.input<S>,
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
}

/** A copy without `g` and `y`, which keep `lastIndex` between `test` calls and so would miss matches on a later read. */
const stateless = (re: RegExp) => (re.global || re.sticky ? new RegExp(re.source, re.flags.replace(/[gy]/g, '')) : re);
const pattern = (item: string | RegExp) => (typeof item === 'string' ? exactName(item) : stateless(item));
const COINS = exactName('Coins');

/** What a need is called in the start event and the failure reason: its label, else its name or pattern source. */
export const needLabel = (n: PlanNeed): string => n.label ?? (typeof n.item === 'string' ? n.item : n.item.source);

const wornCount = (s: BotWorldState, re: RegExp) =>
    s.equipment.filter(i => re.test(i.name)).reduce((a, i) => a + i.count, 0);
/** What `v.held` and a need count: the pack plus what is worn. */
const heldCount = (s: BotWorldState, re: RegExp) => countItems(s, re) + wornCount(s, re);

/** The needs a state is short of, as `N Label (held H)` phrases. */
export function shortNeeds(s: BotWorldState, needs: PlanNeed[]): string[] {
    const out: string[] = [];
    for (const n of needs) {
        const want = n.count ?? 1;
        const held = heldCount(s, pattern(n.item));
        if (held < want) out.push(`${want} ${needLabel(n)} (held ${held})`);
    }
    return out;
}

/**
 * The bank needs a state and a bank record are short of, as `N Label (held H, bank B)` phrases: a need counts the pack,
 * what is worn and the bank, so an item withdrawn since the bank was read still counts. Limitation: the bank record is
 * the last list seen open, so items withdrawn in the last open tick count in both held and bank, and a count-based need
 * can pass when slightly short; a single-item need is exact.
 */
export function shortBankNeeds(s: BotWorldState, bank: ReadonlyMap<string, number>, needs: PlanNeed[]): string[] {
    const out: string[] = [];
    for (const n of needs) {
        const want = n.count ?? 1;
        const re = pattern(n.item);
        const held = heldCount(s, re);
        let banked = 0;
        for (const [name, count] of bank) if (re.test(name)) banked += count;
        if (held + banked < want) out.push(`${want} ${needLabel(n)} (held ${held}, bank ${banked})`);
    }
    return out;
}

/** A `requires` entry to spread into it: the player's combat level is at least `n`. */
export const combatAtLeast = (n: number): Record<string, Predicate> => ({
    [`combat level ${n}+`]: v => v.combatLevel >= n,
});

/** A `requires` entry to spread into it: the base level of `skill` is at least `n` (`Smithing 30+`). */
export const levelAtLeast = (skill: string, n: number): Record<string, Predicate> => ({
    [`${skill.charAt(0).toUpperCase()}${skill.slice(1)} ${n}+`]: v => v.level(skill) >= n,
});

/** How many of `xs` match `re`, at most `within` tiles away when given. */
const countNear = (xs: { name: string; distance: number }[], re: RegExp, within?: number) =>
    xs.filter(e => re.test(e.name) && (within === undefined || e.distance <= within)).length;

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
    return def.phases.map(p => ({ phase: p, result: p.task.params.safeParse(p.params ?? {}) }));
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
        const unknown = unknownParamsReason(p.task, p.params ?? {});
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
}

type End = { status: TaskStatus; reason: string };

/** after - before, per item, leaving out the unchanged. */
function countsDelta(before: Record<string, number>, after: Record<string, number>): Record<string, number> {
    const delta: Record<string, number> = {};
    for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const d = (after[name] ?? 0) - (before[name] ?? 0);
        if (d !== 0) delta[name] = d;
    }
    return delta;
}

/** Adds one phase run, ended as `ref` says, to its phase's summary and to `recent`. */
function tally(
    summary: PhaseSummary,
    recent: PhaseRunRef[],
    ref: PhaseRunRef,
    durationMs: number,
    xpGained: Record<string, number>,
): void {
    summary.runs++;
    summary.statuses[ref.status] = (summary.statuses[ref.status] ?? 0) + 1;
    summary.durationMs += durationMs;
    for (const [skill, xp] of Object.entries(xpGained)) summary.xpGained[skill] = (summary.xpGained[skill] ?? 0) + xp;
    summary.lastReason = ref.reason;
    recent.push(ref);
    if (recent.length > RECENT_RUNS) recent.shift();
}

/** A plan predicate threw: the plan ends `error` with this message. */
class PredicateError extends Error {
    override name = 'PredicateError';
}

/** What a phase's predicates read at a selection: each call or field as written (`inv('Logs')`), with what it gave. */
export type Reads = Record<string, unknown>;
/** Reads one selection keeps per phase: a helper scanning the state must not flood the plan log. */
const MAX_READS = 12;

/**
 * `v`, noting into `reads` what a predicate reads off it: its calls with their arguments, its other
 * fields, and the scalars it reads off `state` by path (`state.player.worldX`). Arrays are handed
 * over unrecorded. Read-only, so the predicate's answer is the same as on `v`.
 */
export function recordReads(v: PlanView, reads: Reads): PlanView {
    const note = (key: string, value: unknown) => {
        if (key in reads || Object.keys(reads).length < MAX_READS) reads[key] = value === undefined ? null : value;
    };
    const watch = (obj: object, path: string): object =>
        new Proxy(obj, {
            get(target, key, receiver) {
                const value: unknown = Reflect.get(target, key, receiver);
                if (typeof key === 'symbol' || Array.isArray(value)) return value;
                if (value !== null && typeof value === 'object') return watch(value, `${path}.${key}`);
                if (typeof value !== 'function') note(`${path}.${key}`, value);
                return value;
            },
        });
    return new Proxy(v, {
        get(target, key, receiver) {
            const value: unknown = Reflect.get(target, key, receiver);
            if (typeof key === 'symbol') return value;
            if (key === 'state') return watch(value as object, 'state');
            if (typeof value !== 'function') {
                note(key, value);
                return value;
            }
            return (...args: unknown[]) => {
                const out: unknown = value.apply(target, args);
                note(`${key}(${args.map(argText).join(', ')})`, out);
                return out;
            };
        },
    });
}
const argText = (a: unknown) =>
    typeof a === 'string' ? `'${a}'` : a instanceof RegExp ? String(a) : (JSON.stringify(a) ?? String(a));

/**
 * What the idle rail compares: total XP, inventory and position. Not HP: a phase that only waited
 * while HP regenerated (or only lost some) has made no progress.
 */
const idleSignature = (s: BotWorldState) => progressSignature(s, { hp: false });
const totalXp = (s: BotWorldState) => s.skills.reduce((n, k) => n + k.experience, 0);

/** `chosen`'s params; a `bank` phase's `depositAllExcept` gets the exact names of the pack's kit items appended (see `PlanDef.kit`). */
function keepKit(def: PlanDef, chosen: Phase, s: BotWorldState): unknown {
    const given = (chosen.params as { depositAllExcept?: unknown } | null)?.depositAllExcept;
    if (!def.kit?.length || chosen.task.name !== 'bank' || !Array.isArray(given)) return chosen.params;
    const res = def.kit.map(k => pattern(k.item));
    const names = new Set(s.inventory.filter(i => res.some(re => re.test(i.name))).map(i => i.name));
    return { ...(chosen.params as object), depositAllExcept: [...given, ...names] };
}

/**
 * The items a kit run must not deposit to make room: the plan's `needs` and every name in a phase's `depositAllExcept`
 * (a resumed start holds the food and stock those phases keep).
 */
function keptNames(def: PlanDef): string[] {
    const listed = def.phases.flatMap(p => {
        const given = (p.params as { depositAllExcept?: unknown } | null)?.depositAllExcept;
        return Array.isArray(given) ? given.filter((n): n is string => typeof n === 'string') : [];
    });
    return [
        ...new Set([...(def.needs ?? []).map(n => pattern(n.item).source), ...listed.map(n => exactName(n).source)]),
    ];
}

/** What `planView` reads besides the state: the plan, and what its run has seen and done so far. */
export interface PlanViewContext {
    def: PlanDef;
    /** Each phase's runs so far, by phase name: `v.runs` reads it and `lastDone`/`lastFailed` check names against it. */
    summaries: ReadonlyMap<string, Pick<PhaseSummary, 'runs'>>;
    last: PlanView['last'];
    /** The bank as last seen open; null before it has been. */
    bank: ReadonlyMap<string, number> | null;
    journal: Pick<JournalMemory, 'text' | 'age'>;
    slayer: SlayerTask | null | undefined;
}

/** The view a plan's predicates read of `s`, as runPlan builds it (lib/plan-equiv.ts builds it too). */
export function planView(s: BotWorldState, ctx: PlanViewContext): PlanView {
    const { def, summaries, last, bank: known, journal: journalSeen, slayer } = ctx;
    const p = s.player;
    /** The previous run ended in one of `statuses` and, when `names` are given, was a run of one of them. */
    const lastWas = (statuses: TaskStatus[], names: string[]) => {
        for (const name of names) if (!summaries.has(name)) throw new Error(`no phase "${name}" in plan "${def.name}"`);
        return !!last && statuses.includes(last.status) && (names.length === 0 || names.includes(last.phase));
    };
    return {
        state: s,
        inv: item => countItems(s, pattern(item)),
        full: s.inventory.length >= INVENTORY_SLOTS,
        free: Math.max(0, INVENTORY_SLOTS - s.inventory.length),
        bank: item => {
            if (!known) return undefined;
            const re = pattern(item);
            let n = 0;
            for (const [name, count] of known) if (re.test(name)) n += count;
            return n;
        },
        level: skill => {
            const k = findSkill(s, skill);
            if (!k) throw new Error(`unknown skill "${skill}"; skills: ${s.skills.map(x => x.name).join(', ')}`);
            return k.baseLevel;
        },
        quest: id => {
            if (!QUESTS[id]) throw new Error(`unknown quest "${id}"; see QUESTS in lib/quests.ts`);
            return questProgress(s, id) ?? 'none';
        },
        questDone: id => {
            if (!QUESTS[id]) throw new Error(`unknown quest "${id}"; see QUESTS in lib/quests.ts`);
            return questProgress(s, id) === 'done';
        },
        hp: { current: s.player?.hp ?? 0, max: s.player?.maxHp ?? 0 },
        runs: name => {
            const summary = summaries.get(name);
            if (!summary) throw new Error(`no phase "${name}" in plan "${def.name}"`);
            return summary.runs;
        },
        last,
        x: p?.worldX ?? 0,
        z: p?.worldZ ?? 0,
        floor: p?.level ?? 0,
        within: spot =>
            !!p &&
            Math.max(Math.abs(p.worldX - spot.x), Math.abs(p.worldZ - spot.z)) <=
                (spot.radius ?? spot.tolerance ?? 0) &&
            (spot.level === undefined || p.level === spot.level),
        held: item => heldCount(s, pattern(item)),
        worn: item => wornCount(s, pattern(item)),
        npcs: (name, within) => countNear(s.nearbyNpcs, pattern(name), within),
        locs: (name, within) => countNear(s.nearbyLocs, pattern(name), within),
        ground: (item, within) => countNear(s.groundItems, pattern(item), within),
        said: (pat, sinceTicks) => {
            const re = stateless(pat);
            const fresh = (e: { tick: number }) => sinceTicks === undefined || s.tick - e.tick <= sinceTicks;
            if (s.dialog.isOpen && s.dialog.text !== undefined && re.test(s.dialog.text)) return true;
            if (s.recentDialogs.some(d => fresh(d) && (d.text.some(l => re.test(l)) || re.test(d.text.join(' ')))))
                return true;
            return s.gameMessages.some(m => fresh(m) && !isPlayerChat(m.type) && re.test(m.text));
        },
        lastDone: (...names) => lastWas(['done'], names),
        lastFailed: (...names) => lastWas(['failed', 'stuck'], names),
        combatLevel: p?.combatLevel ?? 0,
        coins: countItems(s, COINS),
        questStarted: id => {
            if (!QUESTS[id]) throw new Error(`unknown quest "${id}"; see QUESTS in lib/quests.ts`);
            return questProgress(s, id) === 'started';
        },
        journalSays: (id, pat) => {
            if (!QUESTS[id]) throw new Error(`unknown quest "${id}"; see QUESTS in lib/quests.ts`);
            const text = journalSeen.text(id);
            return text === undefined ? undefined : stateless(pat).test(text);
        },
        journalAge: id => {
            if (!QUESTS[id]) throw new Error(`unknown quest "${id}"; see QUESTS in lib/quests.ts`);
            return journalSeen.age(id);
        },
        slayer,
    };
}

export async function runPlan(def: PlanDef, opts: RunPlanOptions): Promise<PlanResult> {
    const { botName, runId, logFile, sinks, stops } = opts;
    const maxIdlePhases = opts.maxIdlePhases ?? DEFAULT_MAX_IDLE_PHASES;
    const maxWaits = opts.maxWaits ?? DEFAULT_MAX_WAITS;
    const emit = (event: Record<string, unknown>) => sinks.event(event);
    const say = (msg: string) => sinks.print(`[plan:${def.name}] ${msg}`);

    /** The bank as last seen open in any state the plan or a phase read: item name -> count. */
    const bankSeen = bankMemory();
    /** The bank as first seen open: the bank the plan started with, for the result's bankDelta. */
    let bankFirst: ReadonlyMap<string, number> | null = null;
    /** Whether a journal text changed (not a first sight) since the current phase run started. */
    let journalChanged = false;
    /** Each quest's journal as last seen open in any state the plan or a phase read. */
    const journalSeen = journalMemory(sight => {
        if (sight.changed) journalChanged = true;
        emit({ type: 'journal', ...sight });
    });
    /** The Slayer task as last said in any state the plan or a phase read. */
    const slayerSeen = slayerMemory(change => emit({ type: 'slayer', ...change }));
    let seen: BotWorldState | null = null;
    /** Game ticks since the plan started (a `ticks:` stop), summed over the states seen; a counter reset rebases. */
    let planTicks = 0;
    let lastPlanTick: number | null = null;
    const observe = (s: BotWorldState): BotWorldState => {
        if (lastPlanTick !== null) planTicks += Math.max(0, s.tick - lastPlanTick);
        lastPlanTick = s.tick;
        seen = s;
        bankSeen.observe(s);
        bankFirst ??= bankSeen.counts();
        journalSeen.observe(s);
        slayerSeen.observe(s);
        return s;
    };
    /** A phase's driver, with every state it hands out observed for the bank and journal memories. */
    const watched = (d: Driver): Driver => watchBank(d, { ...bankSeen, observe });
    /** The bank memory as a record (an event's, a phase run's); null before the bank has been seen open. */
    const bankRecord = () => {
        const counts = bankSeen.counts();
        return counts && Object.fromEntries(counts);
    };

    const first = observe(opts.state());
    const now = opts.now ?? (() => (seen ?? first).tick * TICK_MS);
    const startedAt = now();
    const xpBefore: Record<string, number> = {};
    const levelBefore: Record<string, number> = {};
    for (const k of first.skills) {
        xpBefore[k.name] = k.experience;
        levelBefore[k.name] = k.baseLevel;
    }
    // Rebased onto the post-kit state when a kit ran, so the result's inventoryDelta does not count kit items as gained.
    let invBefore = inventoryCounts(first);
    const respawnsBefore = first.player?.respawnCount ?? 0;

    /** Each phase with its running summary, in plan order. */
    const entries = def.phases.map(p => ({
        phase: p,
        summary: {
            phase: p.name,
            task: p.task.name,
            runs: 0,
            statuses: {},
            durationMs: 0,
            xpGained: {},
            lastReason: null,
        } as PhaseSummary,
    }));
    const summaries = new Map(entries.map(e => [e.phase.name, e.summary]));
    const recent: PhaseRunRef[] = [];
    const screenshots: string[] = [];
    let loops = 0;
    /** The last acting phase run (`TaskDef.observes` runs are not). */
    let last: PlanView['last'] = null;
    /** The phase of the last phase run, of any task: the result's `lastStep`. */
    let lastPhase: string | null = null;
    /** The last phase run ended holding its dialog (`TaskResult.holdsDialog`) and no run has started since. */
    let holdsDialog = false;
    const parsed = parsePhases(def);
    const params = paramsOf(def, parsed);
    /**
     * The phase run in progress, from its start until it is added to its summary: the one a kill
     * cuts short. `result` is its own, once it has one (a kill can come while it is closing).
     */
    let inFlight: {
        phase: string;
        run: PhaseRun;
        startedAt: number;
        xpAtStart: Record<string, number>;
        result: TaskResult | null;
    } | null = null;

    const view = (s: BotWorldState): PlanView =>
        planView(s, { def, summaries, last, bank: bankSeen.counts(), journal: journalSeen, slayer: slayerSeen.task() });

    /** Evaluates a plan predicate (or onFail); a throw becomes a PredicateError naming its owner. */
    const ask = <T>(owner: Phase | null, what: string, f: () => T): T => {
        try {
            return f();
        } catch (e) {
            throw new PredicateError(`${owner ? `phase "${owner.name}"` : 'plan'} ${what} threw: ${errMessage(e)}`);
        }
    };

    const stateOrNull = (): BotWorldState | null => {
        try {
            return observe(opts.state());
        } catch {
            return null;
        }
    };

    /** The clock when the plan ended, set by `finish` before the XP settle. */
    let endedAt: number | null = null;

    /** The plan's result from its runs so far (by default the ones added up) and the world now. */
    const build = (
        status: TaskStatus,
        reason: string,
        runs: { phases: PhaseSummary[]; recent: PhaseRunRef[]; lastStep: string | null } = {
            phases: [...summaries.values()],
            recent,
            lastStep: lastPhase,
        },
    ): PlanResult => {
        const s = stateOrNull() ?? seen ?? first;
        const levelsGained: Record<string, { from: number; to: number }> = {};
        for (const k of s.skills) {
            const from = levelBefore[k.name] ?? k.baseLevel;
            if (k.baseLevel > from) levelsGained[k.name] = { from, to: k.baseLevel };
        }
        const bankLast = bankSeen.counts();
        const p = s.player;
        const stepRuns: Record<string, number> = {};
        for (const sum of runs.phases) if (sum.runs) stepRuns[sum.phase] = sum.runs;
        return {
            task: `plan:${def.name}`,
            bot: botName,
            runId,
            ...tickRateFields(opts.tickRate?.get()),
            status,
            reason,
            params,
            durationMs: (endedAt ?? now()) - startedAt,
            loops,
            stepRuns,
            lastStep: runs.lastStep,
            xpGained: xpGainedSince(s, xpBefore),
            levelsGained,
            inventoryDelta: countsDelta(invBefore, inventoryCounts(s)),
            ...(bankFirst &&
                bankLast && { bankDelta: countsDelta(Object.fromEntries(bankFirst), Object.fromEntries(bankLast)) }),
            finalPos: p ? { x: p.worldX, z: p.worldZ, level: p.level } : null,
            hp: p ? { current: p.hp, max: p.maxHp } : null,
            inCombat: p ? p.combat.inCombat : null,
            screenshots,
            logFile,
            phases: runs.phases,
            recent: runs.recent,
            // A plan that ends done on a phase run holding its dialog hands it on like that run would. Any other
            // status has no later phase to answer the dialog, so the epilogue must be free to defend the bot.
            ...(holdsDialog && status === 'done' && { holdsDialog: true as const }),
        };
    };

    /**
     * Reads PLAN_SETTLE_TICKS more states before a plan that ended done builds its result: a reward lump (a quest's
     * XP) is granted in the server tick that flips the quest varp, but the client publishes the stat in a state after
     * the one carrying the varp, so it can land after the predicate that ended the plan holds, and the result is
     * the first-to-final difference. No fight to wait out and no guard: the bot is
     * idle once the plan is done, and a failing or erroring plan reports the world as it is.
     */
    const settleXp = async (): Promise<void> => {
        // No phase ran (loops === 0): there is no baseline state to settle against.
        if (!opts.nextTick || loops === 0) return;
        for (let i = 0; i < PLAN_SETTLE_TICKS; i++) {
            let s: BotWorldState;
            try {
                s = await opts.nextTick();
            } catch {
                // A client that stopped publishing: the result reads the last state seen.
                return;
            }
            observe(s);
        }
    };

    /**
     * The world after a phase run once it stops changing (see `PlanDef.settle`), from `after`, the state read as the
     * run returned. Off the phase run: its driver reads none of these, so its recording and duration don't hold them.
     */
    const settlePhase = async (p: Phase, after: BotWorldState | null): Promise<BotWorldState | null> => {
        if (!opts.nextTick || !(p.settle ?? def.settle ?? true)) return after;
        let prev = after;
        let reads = 0;
        while (reads < PHASE_SETTLE_READS) {
            let s: BotWorldState;
            try {
                s = await opts.nextTick();
            } catch {
                // A client that stopped publishing: the selection reads the last state seen.
                break;
            }
            reads++;
            observe(s);
            const same = prev !== null && idleSignature(prev) === idleSignature(s);
            prev = s;
            if (same) break;
        }
        const changed = (after && idleSignature(after)) !== (prev && idleSignature(prev));
        if (reads > 1 || changed) emit({ type: 'settle', phase: p.name, reads, changed });
        return prev;
    };

    /** Whether the tick rate is in the log: in the start event, else a `tick-rate` event once measured. */
    let startRateLogged = false;
    const noteTickRate = (): void => {
        const rate = opts.tickRate?.get();
        if (!rate || startRateLogged) return;
        startRateLogged = true;
        emit({ type: 'tick-rate', ...tickRateFields(rate) });
    };
    const finish = async (status: TaskStatus, reason: string): Promise<PlanResult> => {
        // The plan's duration is up to its end; the settle's ticks are not the plan's work.
        endedAt = now();
        if (status === 'done') await settleXp();
        // Resolved by now but for a plan shorter than the measurement; bounded by it.
        await opts.tickRate?.done;
        noteTickRate();
        const result = build(status, reason);
        emit({ type: 'result', ...result });
        say(`${status}: ${reason}`);
        return result;
    };

    // Copies, so a kill's result leaves the plan's own totals as they were.
    opts.onKillable?.(reason => {
        const phases = entries.map(({ summary }) => ({
            ...summary,
            statuses: { ...summary.statuses },
            xpGained: { ...summary.xpGained },
        }));
        const runs = [...recent];
        const f = inFlight;
        if (!f) return build('error', reason, { phases, recent: runs, lastStep: lastPhase });
        const own = f.result;
        const summary = phases.find(p => p.phase === f.phase);
        if (summary)
            tally(
                summary,
                runs,
                {
                    phase: f.phase,
                    runId: f.run.runId,
                    logFile: f.run.logFile,
                    status: own?.status ?? 'error',
                    reason: own?.reason ?? reason,
                },
                own?.durationMs ?? now() - f.startedAt,
                own?.xpGained ?? xpGainedSince(stateOrNull() ?? seen ?? first, f.xpAtStart),
            );
        return build('error', reason, { phases, recent: runs, lastStep: f.phase });
    });

    /** What every phase run's executeTask gets; `extra` is what differs (the clock, the external stop). */
    const phaseOptions = (
        run: PhaseRun,
        rawParams: unknown,
        bank: ExecuteOptions['bank'],
        extra: Pick<ExecuteOptions, 'now' | 'externalStop'>,
    ): ExecuteOptions => ({
        driver: watched(run.driver),
        sinks: run.sinks,
        botName,
        runId: run.runId,
        logFile: run.logFile,
        rawParams,
        stops: [],
        partOf: runId,
        ...(opts.tickRate && { tickRate: opts.tickRate }),
        ...extra,
        ...(opts.pathfinder && { pathfinder: opts.pathfinder }),
        ...(bank && { bank }),
    });
    /** Closes a phase run. Never throws: a failed close is logged, so it can't replace the run's outcome or its error. */
    const closeRun = async (name: string, run: PhaseRun) => {
        try {
            await run.close?.();
        } catch (e) {
            emit({ type: 'close-error', phase: name, runId: run.runId, message: errMessage(e) });
            say(`phase ${name}: closing run ${run.runId} threw: ${errMessage(e)}`);
        }
    };
    /** The phase-end event of a run (per run, so a viewer can rate a phase while the plan runs). */
    const emitPhaseEnd = (name: string, run: PhaseRun, result: TaskResult, onFail?: OnFailDecision) =>
        emit({
            type: 'phase-end',
            phase: name,
            runId: run.runId,
            status: result.status,
            reason: result.reason,
            durationMs: result.durationMs,
            xpGained: result.xpGained,
            ...(onFail && { onFail }),
        });

    /**
     * Runs the `bank` task for the plan's kit (`PlanDef.kit`) as a phase run of its own, outside the phase summaries.
     * Returns the plan's end when it fails, else null.
     */
    const resolveKit = async (): Promise<PlanResult | null> => {
        const kit = def.kit ?? [];
        const kitParams = {
            kit: kit.map(k => ({ item: pattern(k.item).source, count: k.count ?? 1 })),
            keep: keptNames(def),
        };
        const kitPhase = phase(bankTask, kitParams, { name: KIT_PHASE });
        const index = loops++;
        const bank = bankRecord() ?? undefined;
        const run = opts.newPhaseRun(kitPhase, index, bank && { bank });
        say(`kit: fetching ${shortNeeds(first, kit).join(', ')} from the bank`);
        emit({ type: 'phase-start', phase: KIT_PHASE, index, runId: run.runId, logFile: run.logFile });
        const flight = {
            phase: KIT_PHASE,
            run,
            startedAt: now(),
            xpAtStart: Object.fromEntries(first.skills.map(k => [k.name, k.experience])),
            result: null as TaskResult | null,
        };
        inFlight = flight;
        let result: TaskResult;
        try {
            result = await executeTask(bankTask, phaseOptions(run, kitParams, bank, { now }));
            flight.result = result;
        } finally {
            await closeRun(KIT_PHASE, run);
        }
        inFlight = null;
        screenshots.push(...result.screenshots);
        emitPhaseEnd(KIT_PHASE, run, result);
        if (result.status === 'done') return null;
        return finish(result.status === 'error' ? 'error' : 'failed', `plan kit: ${result.reason}`);
    };

    emit({
        type: 'start',
        plan: def.name,
        bot: botName,
        ...tickRateFields(opts.tickRate?.get()),
        phases: params.phases,
        requires: Object.keys(def.requires ?? {}),
        ...(def.needs?.length ? { needs: def.needs.map(needLabel) } : {}),
        ...(def.bankNeeds?.length ? { bankNeeds: def.bankNeeds.map(needLabel) } : {}),
        ...(def.kit?.length ? { kit: def.kit.map(needLabel) } : {}),
        stops,
    });
    startRateLogged = opts.tickRate?.get() !== undefined;
    say(
        `start: ${def.phases.map(p => p.name).join(', ')}${stops.length ? ` until ${stops.map(describeStop).join(' | ')}` : ''}`,
    );

    // Rails before acting: a typo fails the plan now, not after an hour of its first phase.
    const invalid = invalidParams(def, parsed);
    if (invalid.length) return finish('error', invalid[0]!);
    try {
        validateStops(stops, first);
    } catch (e) {
        return finish('error', errMessage(e));
    }

    // The kit before the needs: a tool left in the bank is fetched, so neither the needs nor a phase's preflight refuse it.
    let started = first;
    if (def.kit?.length && shortNeeds(first, def.kit).length) {
        const failure = await resolveKit();
        if (failure) return failure;
        started = observe(opts.state());
        invBefore = inventoryCounts(started);
    }

    /** `bankNeeds` not yet checked: they wait for the first sight of the open bank. */
    let bankNeedsPending = !!def.bankNeeds?.length;
    // `needs` are start-only (a resumed plan has used some up); `needsUnless` also cancels the later bankNeeds check.
    if (def.needs?.length || def.bankNeeds?.length) {
        try {
            const fv = view(started);
            const resumed = def.needsUnless ? ask(null, 'needsUnless', () => def.needsUnless!(fv)) : false;
            if (resumed) bankNeedsPending = false;
            const short = resumed || !def.needs?.length ? [] : shortNeeds(started, def.needs);
            if (short.length) return finish('failed', `plan needs ${short.join(', ')}`);
        } catch (e) {
            if (e instanceof PredicateError) return finish('error', e.message);
            throw e;
        }
    }

    /** Consecutive failures per phase, cleared when it ends `done`. */
    const fails = new Map<string, number>();
    /** The phase of each consecutive `until`-ended wait run, of any phase; cleared by any other run. */
    let waitRun: string[] = [];
    /** The phase of each consecutive `TaskDef.observes` run, of any phase; cleared by any acting run. */
    let lookRun: string[] = [];
    /** The phase that just failed with 'continue', skipped by the next selection. */
    let skip: string | null = null;
    /** The phases of the current run of idle phases, in order. */
    let idle: IdleRun[] = [];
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
            const s = observe(opts.state());
            noteTickRate();
            const selectedAt = now();
            // A respawn no phase reported (between two phase runs): the plan's inventory and position
            // assumptions died with the bot, so the runner must look, not carry on.
            const respawns = (s.player?.respawnCount ?? 0) - respawnsBefore;
            if (respawns > 0)
                return finish(
                    'failed',
                    `died between phases (${respawns} respawn${respawns === 1 ? '' : 's'} since the plan started)${last ? `; last: ${last.phase} ${last.status}: ${last.reason}` : ''}`,
                );
            const stop = checkStops(stops, s, xpBefore, selectedAt - startedAt, planTicks);
            if (stop) return finish('done', stop);
            const v = view(s);
            // No fight to wait out here: no phase is running, and none is started.
            const planReads: Reads = {};
            if (planUntil && ask(null, 'until', () => planUntil(recordReads(v, planReads))))
                return finish('done', PLAN_UNTIL);
            for (const [need, holds] of Object.entries(def.requires ?? {}))
                if (!ask(null, `requires "${need}"`, () => holds(v))) return finish('failed', `plan requires ${need}`);
            const banked = bankNeedsPending ? bankSeen.counts() : null;
            if (banked) {
                bankNeedsPending = false;
                const short = shortBankNeeds(s, banked, def.bankNeeds ?? []);
                if (short.length) return finish('failed', `plan needs ${short.join(', ')}`);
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
                bank: bankRecord(),
            });
            if (!entry)
                return finish(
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
                const st = observe(state);
                const planStop = checkStops(stops, st, xpBefore, checkedAt - startedAt, planTicks);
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

            const index = loops++;
            say(`phase ${index + 1}: ${chosen.name}`);
            running = chosen;
            holdsDialog = false;
            // The bank as last seen open, for the phase's walks to plan a detour on (ExecuteOptions.bank).
            const bank = bankRecord() ?? undefined;
            const run = opts.newPhaseRun(chosen, index, bank && { bank });
            // Names the phase's own log while it runs; phase-end alone would leave a live viewer guessing.
            emit({ type: 'phase-start', phase: chosen.name, index, runId: run.runId, logFile: run.logFile });
            const flight = {
                phase: chosen.name,
                run,
                startedAt: selectedAt,
                xpAtStart: Object.fromEntries(s.skills.map(k => [k.name, k.experience])),
                result: null as TaskResult | null,
            };
            inFlight = flight;
            let result: TaskResult;
            journalChanged = false;
            try {
                result = await executeTask(
                    chosen.task,
                    phaseOptions(run, keepKit(def, chosen, s), bank, {
                        externalStop,
                        // One clock for the plan's stops and the phase's watchdog and durations.
                        now: phaseNow,
                    }),
                );
                flight.result = result;
                holdsDialog = result.holdsDialog === true;
            } finally {
                await closeRun(chosen.name, run);
            }
            running = null;
            /** What the run read changed a journal: progress the idle signature does not see. */
            const journalMoved = journalChanged;
            // Aged before the settle, so a journal still open in the settle's reads is a sight after the run.
            if (!observes) journalSeen.aged();

            tally(
                summary,
                recent,
                {
                    phase: chosen.name,
                    runId: run.runId,
                    logFile: run.logFile,
                    status: result.status,
                    reason: result.reason,
                    ...(result.warnings && result.warnings.length > 0 && { warnings: result.warnings }),
                },
                result.durationMs,
                result.xpGained,
            );
            inFlight = null;
            screenshots.push(...result.screenshots);
            lastPhase = chosen.name;
            if (!observes)
                last = {
                    phase: chosen.name,
                    status: result.status,
                    reason: result.reason,
                    ...(result.code !== undefined && { code: result.code }),
                    ...(result.endedBy !== undefined && { endedBy: result.endedBy }),
                };
            const phaseEnd = (onFail?: OnFailDecision) => emitPhaseEnd(chosen.name, run, result, onFail);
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
                    const d = typeof onFail === 'function' ? ask(chosen, 'onFail', () => onFail(result)) : onFail;
                    decision = d === 'continue' || d === 'retry' ? d : 'fail';
                } catch (e) {
                    // A throwing onFail ends the plan in error; the run still ended, so its end is logged first.
                    phaseEnd();
                    throw e;
                }
            }
            phaseEnd(decision);

            if (ext.error) return finish('error', ext.error);
            if (result.status === 'error') return finish('error', `${chosen.name}: ${result.reason}`);
            // A death ends the plan whatever onFail says: the runner has to see what happened.
            if (result.endedBy === DEATH_GUARD)
                // the engine's reason is `<guard>: <why>`; the phase name already says who died
                return finish('failed', `${chosen.name}: ${result.reason.replace(`${DEATH_GUARD}: `, '')}`);
            if (ext.planEnd)
                // The plan is ending: a phase that did not end done (a guard failing the settle, or any other failure on
                // that tick) fails the plan, and onFail is not consulted.
                return result.status === 'done'
                    ? finish(ext.planEnd.status, ext.planEnd.reason)
                    : finish(result.status, `${chosen.name}: ${result.reason}`);
            if (result.status === 'done') {
                fails.delete(chosen.name);
            } else {
                const n = (fails.get(chosen.name) ?? 0) + 1;
                fails.set(chosen.name, n);
                if (decision === 'fail' || decision === undefined)
                    return finish(result.status, `${chosen.name}: ${result.reason}`);
                if (n >= (chosen.maxFails ?? def.defaults?.maxFails ?? DEFAULT_MAX_FAILS))
                    return finish('failed', `${chosen.name} failed ${n} times in a row: ${result.reason}`);
                // A look leaves the skip as the acting run before it set it (TaskDef.observes).
                if (decision === 'continue' && !observes) skip = chosen.name;
            }

            // Settled before the retry's early return too: every selection reads a world that stopped changing.
            const after = await settlePhase(chosen, stateOrNull());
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
                    'failed',
                    names.length === 1
                        ? `${names[0]} waited ${waitRun.length} times in a row with its until met each time`
                        : `waited ${waitRun.length} times in a row across ${names.join(', ')} with their untils met each time`,
                );
            }
            if (decision === 'retry' || waited) {
                prevDone = null;
                continue;
            }
            const end = after && idleSignature(after);
            const isIdle = end !== null && (end === signature || endsSinceXp.has(end));
            if (end !== null) endsSinceXp.add(end);
            idle = isIdle ? [...idle, { name: chosen.name, status: result.status, reason: result.reason }] : [];
            // A phase that ended done, in the state it started in, right after it ended done: chosen again
            // and finished at once, it has nothing left to do. No need to wait out the full rail.
            const instantRepeat = result.status === 'done' && end === signature && prevDone === chosen.name;
            prevDone = result.status === 'done' ? chosen.name : null;
            const ended = idleEnd(idle, maxIdlePhases, instantRepeat, planUntil !== undefined);
            if (ended) return finish(ended.status, ended.reason);
        }
    } catch (e) {
        if (e instanceof PredicateError) return finish('error', e.message);
        emit({ type: 'exception', message: errMessage(e), stack: e instanceof Error ? e.stack : undefined });
        if (running) return finish('error', `phase "${running.name}" threw: ${errMessage(e)}`);
        return finish('error', `plan threw: ${errMessage(e)}`);
    }
}
