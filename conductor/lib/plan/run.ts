// A plan run's state (PlanRun: its options, memories, clock, ledger, phase summaries and in-flight run) and the few
// functions every piece of the runner reads it through.
import { Ran } from '../ran';
import { wakeMemory } from './wake-memory';
import type { OwedPrayer } from '../owed-prayers';
import type { Way } from '../way';
import type { RunStart } from '../engine/run';
import type { BotWorldState } from '../../../sdk/types';
import type { Driver } from '../../core/interpret';
import type { WalkSpells } from '../../actions/context';
import type { Pathfinder } from '../../actions/paths';
import { type BankMemory, bankMemory } from '../bank-memory';
import { safeSpotTracker } from '../epilogue/safe-spot';
import type { ShelfLack } from '../restock';
import { type ShelfMemory, shelfMemory } from '../shelf-memory';
import { type TheftMemory, theftMemory } from '../theft-memory';
import { type JournalMemory, journalMemory } from '../journal-memory';
import { runLedger, type RunLedger, tickRateLog } from '../run-ledger';
import { type PaceMemory, paceMemory } from '../pace';
import type { CrowdFeed } from '../crowd-feed';
import type { PaceStore } from '../pace-record';
import { GainWatch } from '../gain-watch';
import { type SlayerMemory, slayerMemory } from '../slayer';
import { emptyShare } from '../time-share';
import { walkOuts } from './walk-out';
import type { StopCondition } from '../stop';
import type { Sinks, TaskResult, TaskStatus } from '../task';
import type { TickRateSource } from '../tick-rate';
import { errMessage, TICK_MS } from '../util';
import type {
    Phase,
    PhaseRunRef,
    PhaseSummary,
    PlanDef,
    PlanEndCode,
    PlanParams,
    PlanResult,
    PlanView,
    Predicate,
} from '../plan';

/** What one phase run is given: its own driver, log and recording. */
export interface PhaseRun {
    driver: Driver;
    sinks: Sinks;
    runId: string;
    logFile: string;
    /** Where the run counts what acted, for a caller that reports it of a killed run too; default the plan's own. */
    ran?: Ran;
    /** Called once the run has its result (closing its driver and recording). */
    close?(): void | Promise<void>;
}

export interface RunPlanOptions {
    /** DeathBook.owesCure: only then is a hurt bot cured before a phase (wake.ts). */
    owesCure?(): boolean;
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
    /** The process's run start (ExecuteOptions.runStart), given to each phase run. */
    runStart?: RunStart;
    /** ExecuteOptions.unsafeEnd, for the run the plan ends with. */
    unsafeEnd?: (s: BotWorldState) => boolean;
    /** Reads the world between phases. */
    state(): BotWorldState;
    /**
     * The bank as the caller knows it now (a route leg's, LegRun.bank): the plan's predicates read it from the start, and
     * its bankDelta is against it. `bankNeeds` are still judged only once this run has seen the bank open.
     */
    bank?: ReadonlyMap<string, number>;
    /** Where what the phases' `pace` measured is kept over a restart; without it each run starts anew. */
    pace?: PaceStore;
    /** How long the bot has gained nothing, over the process's plans; default this plan's own. */
    gains?: GainWatch;
    /** The players in the areas the world feed counts, on a server that has one. */
    crowds?: CrowdFeed;
    /** `PlanView.purse` for the plan's predicates (a route leg's, LegRun.purse). */
    purse?: PlanView['purse'];
    /** The shelves the process has seen (shelf-memory.ts), which the plan's predicates read; default those of this run. */
    shelves?: ShelfMemory;
    /** The thefts the process knows of (theft-memory.ts), read the same way. */
    thefts?: TheftMemory;
    /**
     * Another run follows this one at once (a route's next leg, LegRun.handover) and this holds when what this one was for
     * is done: a plan that ends done with it true reads no late reward XP (settle.ts `settleXp`), unless its last phase
     * is of a task whose rewards come late.
     */
    handover?: Predicate;
    /** A route's leg that may still wait logged out for a sold-out shelf: a shop phase waits COUNTER_TICKS at most, once. `again` as PlanView has it. */
    waitsOut?: true | 'again';
    /** Resolves with the next published state; the plan reads a few after it ends done, for late reward XP. */
    nextTick?(): Promise<BotWorldState>;
    /**
     * A new phase run; `index` counts the plan's phase runs from 0. `inputs.params` is what its task is given (a phase's
     * computed params worked out, and what the plan adds to them), absent when working them out threw. `inputs.bank` is the bank record it starts with
     * (ExecuteOptions.bank), `walkSpells` the leave its walks have to cast, `ways` the plan's dangerous ways, `owedPrayers` the
     * prayers the runs before it left to be switched off and `prayersGoOn` that its own are seen to after it, for the run's recorded inputs.
     */
    newPhaseRun(
        phase: Phase,
        index: number,
        inputs?: {
            params?: unknown;
            bank?: Record<string, number>;
            walkSpells?: WalkSpells;
            ways?: readonly Way[];
            owedPrayers?: readonly OwedPrayer[];
            prayersGoOn?: boolean;
        },
    ): PhaseRun;
    /** Phases in a row that change nothing before the plan fails. Default in rails.ts. */
    maxIdlePhases?: number;
    /** The same phase ending done this many times in a row with no progress (rails.ts DEFAULT_MAX_NO_PROGRESS_DONES). */
    maxNoProgressDones?: number;
    /** Consecutive `until`-ended wait runs, of any phase, that fail the plan. Default in rails.ts. */
    maxWaits?: number;
    /**
     * Called once, before the plan acts, with a function that adds up the plan so far as a result
     * ending `error` with `reason`, the phase run in progress counted as one that ended so: for a
     * plan killed from outside, which never returns its own. The function emits nothing.
     */
    onKillable?(killed: (reason: string) => PlanResult): void;
}

/** How a plan ends: its result's status and reason, and the code of an end of the plan's own (PlanResult). */
export interface PlanEnd {
    status: TaskStatus;
    reason: string;
    code?: PlanEndCode;
    /** PlanResult.failedPhase */
    phase?: string;
    /** PlanResult.ranOut */
    ranOut?: true;
    /** PlanResult.deadEnd */
    deadEnd?: string;
}

/** A plan predicate threw: the plan ends `error` with this message. */
export class PredicateError extends Error {
    override name = 'PredicateError';
}

/** Evaluates a plan predicate (or onFail), a phase's or the plan's own; a throw becomes a PredicateError naming its owner. */
export function ask<T>(owner: Phase | null, what: string, f: () => T): T {
    try {
        return f();
    } catch (e) {
        throw new PredicateError(`${owner ? `phase "${owner.name}"` : 'plan'} ${what} threw: ${errMessage(e)}`);
    }
}

/**
 * The phase run in progress, from its start until it is added to its summary: the one a kill
 * cuts short. `result` is its own, once it has one (a kill can come while it is closing).
 */
export interface InFlight {
    phase: string;
    run: PhaseRun;
    startedAt: number;
    /** The game tick the phase run started at. */
    startTick: number;
    xpAtStart: Record<string, number>;
    /** What of it acted so far (TaskResult.ran). */
    ran: Ran;
    result: TaskResult | null;
}

/** What the pieces of the runner share of one plan run. Built by reading the plan's first state. */
export class PlanRun {
    readonly def: PlanDef;
    readonly opts: RunPlanOptions;
    /** A plan result's params: each phase's task and parsed params. */
    readonly params: PlanParams;
    readonly emit: (event: Record<string, unknown>) => void;
    readonly say: (msg: string) => void;
    /** The way out of each bank phase, learned from the run that follows it. */
    readonly walkOuts = walkOuts();
    /** The bank as last seen open in any state the plan or a phase read: item name -> count. */
    readonly bankSeen: BankMemory;
    /** Each shop's shelf as last seen open. */
    readonly shelves: ShelfMemory;
    /** The market owners robbed lately. */
    readonly thefts: TheftMemory;
    /** The bank as first seen open: the bank the plan started with, for the result's bankDelta. */
    bankFirst: ReadonlyMap<string, number> | null = null;
    /** Whether this run has seen the bank open. */
    bankOpened = false;
    /** Whether a journal text changed (not a first sight) since the current phase run started. */
    journalChanged = false;
    /** Each quest's journal as last seen open in any state the plan or a phase read. */
    readonly journalSeen: JournalMemory;
    /** The Slayer task as last said in any state the plan or a phase read. */
    readonly slayerSeen: SlayerMemory;
    readonly gains: GainWatch;
    /** The phase runs ended for want of a gain. */
    gainlessEnds = 0;
    /** What the phases with a `pace` measured at their spots for the present Slayer task. */
    readonly pace: PaceMemory;
    /** Where the bot last stood out of combat, and the last poisoning seen: what a `disengage` run is told. */
    readonly safe = safeSpotTracker();
    /** Escapes made for each phase since a run of it last started (escape.ts). */
    readonly escapes = new Map<string, number>();
    /** Protection prayers (indices) the engine or a `disengage` switched on and left on: no phase's to keep (own-prayers.ts). */
    readonly ownPrayers = new Set<number>();
    /** The prayers the last run left to be switched off, or handed to the next one's fight (lib/owed-prayers.ts): each run gets them. */
    owedPrayers: readonly OwedPrayer[] = [];
    /** PlanResult.prayersKept */
    prayersKept: string[] = [];
    /** The phases a pack slot was freed for since a run of them last ended for another reason (room.ts). */
    readonly roomMade = new Set<string>();
    /** `loops` after the last run of a healing at a bank (feed.ts): none is begun again before a phase has run. */
    healedAt = -1;
    /** The way back of a bot that woke hurt (wake.ts). */
    readonly wake = wakeMemory();
    seen: BotWorldState | null = null;
    /** Game ticks since the plan started (a `ticks:` stop), summed over the states seen; a counter reset rebases. */
    planTicks = 0;
    lastPlanTick: number | null = null;
    /** Game ticks the kit fetch (a bank run outside the phase summaries) took: counted as bank time (lib/time-share.ts). */
    kitTicks = 0;
    /** The plan started short of its kit where no walk reaches a bank: fetched once one is (kit.ts). */
    kitOwed = false;
    /** `PlanDef.bankNeeds` not yet checked: they wait for the first sight of the open bank. */
    bankNeedsPending: boolean;
    /** The bank was open since `bankNeeds` were last judged: those with a `when` are judged anew. */
    bankSeenAgain = false;
    /** The state the plan starts from; replaceable: read again once a trade found open is declined (old-trade.ts). */
    first: BotWorldState;
    readonly now: () => number;
    readonly startedAt: number;
    readonly ledger: RunLedger;
    readonly respawnsBefore: number;
    /** Each phase with its running summary, in plan order. */
    readonly entries: { phase: Phase; summary: PhaseSummary }[];
    readonly summaries: Map<string, PhaseSummary>;
    readonly recent: PhaseRunRef[] = [];
    readonly screenshots: string[] = [];
    loops = 0;
    /** What `PlanDef.alerts` and the optional `bankNeeds` have said, each once. */
    readonly warnings = new Set<string>();
    /**
     * The phases' walks that left a better teleport out for want of its runes (`TaskResult.diagnostics`): once a walk,
     * which may have cast another teleport.
     */
    teleportsLeftOut = 0;
    /** What acted (TaskResult.ran): the plan's own waits and fallbacks, and its finished phase runs'. */
    readonly ran = new Ran();
    private readonly tallied = new Map<string, number>();
    /** `PlanView.tally`: predicates are read many times on the way to one selection, and count once. */
    tally(name: string): void {
        if (this.tallied.get(name) === this.loops) return;
        this.tallied.set(name, this.loops);
        this.ran.add(name);
    }
    /** What the last run of each phase was short of for want of stock (lacksToWaitFor). */
    readonly soldOut = new Map<string, ShelfLack[]>();
    /** The counter each shop phase was last sent to: one phase may go on to the next shop (lib/shops.ts). */
    readonly counters = new Map<string, string>();
    /** What the shop phases bought (PlanResult.bought). */
    readonly bought = new Map<string, number>();
    /** What phases' `counts` have named, and how often (`PlanView.count`). */
    readonly counted = new Map<string, number>();
    count(name: string): number {
        return this.counted.get(name) ?? 0;
    }
    /** The last acting phase run (`TaskDef.observes` runs are not). */
    last: PlanView['last'] = null;
    /** The phase of the last phase run, of any task: the result's `lastStep`. */
    lastPhase: string | null = null;
    /** The `eatBelow` of the last phase run that had one (TaskResult.eatBelow). */
    eatBelow: number | undefined;
    /** The last phase run ended holding its dialog (`TaskResult.holdsDialog`) and no run has started since. */
    holdsDialog = false;
    inFlight: InFlight | null = null;
    /** The clock when the plan ended, set by `finish` before the XP settle. */
    endedAt: number | null = null;
    readonly rateLog: ReturnType<typeof tickRateLog>;

    constructor(def: PlanDef, opts: RunPlanOptions, params: PlanParams) {
        this.def = def;
        this.opts = opts;
        this.params = params;
        const { sinks } = opts;
        this.bankNeedsPending = !!def.bankNeeds?.length;
        this.emit = event => sinks.event(event);
        this.say = msg => sinks.print(`[plan:${def.name}] ${msg}`);
        this.bankSeen = bankMemory(opts.bank);
        this.gains = opts.gains ?? new GainWatch();
        this.gains.begin();
        this.shelves = opts.shelves ?? shelfMemory();
        this.thefts = opts.thefts ?? theftMemory();
        this.journalSeen = journalMemory(sight => {
            if (sight.changed) this.journalChanged = true;
            this.emit({ type: 'journal', ...sight });
        });
        this.pace = paceMemory(opts.pace?.kept(), record => opts.pace?.write(record));
        // those of every plan: one that buys for another reads what it counts by
        for (const [name, n] of Object.entries(this.pace.keptCounts())) this.counted.set(name, n);
        this.slayerSeen = slayerMemory(change => {
            // The gem only repeats the task there is; anything else said starts or ends one.
            if (change.event !== 'gem') this.pace.clear();
            this.emit({ type: 'slayer', ...change });
        });
        this.first = observe(this, opts.state());
        this.now = opts.now ?? (() => (this.seen ?? this.first).tick * TICK_MS);
        this.startedAt = this.now();
        this.ledger = runLedger(this.first);
        this.respawnsBefore = this.first.player?.respawnCount ?? 0;
        this.entries = def.phases.map(p => ({
            phase: p,
            summary: {
                phase: p.name,
                task: p.task.name,
                runs: 0,
                statuses: {},
                durationMs: 0,
                ticks: 0,
                timeShare: emptyShare(),
                xpGained: {},
                lastReason: null,
            } as PhaseSummary,
        }));
        this.summaries = new Map(this.entries.map(e => [e.phase.name, e.summary]));
        this.rateLog = tickRateLog(opts.tickRate, this.emit);
    }
}

/** Says a plan warning loudly, the first time, for the log, the events and the result. */
export function warn(run: PlanRun, message: string): void {
    if (run.warnings.has(message)) return;
    run.warnings.add(message);
    run.say(`WARNING: ${message}`);
    run.emit({ type: 'warning', warning: message });
}

/** Notes `s` as the plan's latest state, in its tick count and its bank, journal and Slayer memories; returns it. */
export function observe(run: PlanRun, s: BotWorldState): BotWorldState {
    if (run.lastPlanTick !== null) run.planTicks += Math.max(0, s.tick - run.lastPlanTick);
    run.lastPlanTick = s.tick;
    run.seen = s;
    run.safe.observe(s);
    run.bankSeen.observe(s);
    run.shelves.observe(s);
    run.thefts.observe(s);
    run.bankOpened ||= s.bank.isOpen;
    run.bankSeenAgain ||= s.bank.isOpen && !run.bankNeedsPending && !!run.def.bankNeeds?.some(n => n.when);
    run.bankFirst ??= run.bankSeen.counts();
    run.journalSeen.observe(s);
    run.slayerSeen.observe(s);
    run.pace.observe(s);
    run.gains.observe(s);
    return s;
}

/** A fresh state, observed; null when the read throws. */
export function stateOrNull(run: PlanRun): BotWorldState | null {
    try {
        return observe(run, run.opts.state());
    } catch {
        return null;
    }
}

/** The bank memory as a record (an event's, a phase run's); null before the bank has been seen open. */
export function bankRecord(run: PlanRun): Record<string, number> | null {
    const counts = run.bankSeen.counts();
    return counts && Object.fromEntries(counts);
}

/** The tick the latest state the plan saw is at, never before `startTick`. */
export const phaseEndTick = (run: PlanRun, startTick: number): number =>
    Math.max(startTick, (run.seen ?? run.first).tick);
