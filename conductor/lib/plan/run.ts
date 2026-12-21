// A plan run's state (PlanRun: its memories, clock, ledger, phase summaries and in-flight run) and what every phase run shares: observe, the phase's ExecuteOptions, its close and its phase-end event.
import type { BotWorldState } from '../../../sdk/types';
import type { Driver } from '../../core/interpret';
import { type BankMemory, bankMemory, watchBank } from '../bank-memory';
import type { ExecuteOptions } from '../engine';
import { type JournalMemory, journalMemory } from '../journal-memory';
import { runLedger, type RunLedger, tickRateLog } from '../run-ledger';
import { type SlayerMemory, slayerMemory } from '../slayer';
import { emptyShare } from '../time-share';
import type { TaskResult } from '../task';
import { errMessage, TICK_MS } from '../util';
import type {
    OnFailDecision,
    Phase,
    PhaseRun,
    PhaseRunRef,
    PhaseSummary,
    PlanDef,
    PlanParams,
    PlanView,
    RunPlanOptions,
} from '../plan';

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
    result: TaskResult | null;
}

/** What runPlan and its pieces (settle, result, kit) share of one plan run. Built by reading the plan's first state. */
export class PlanRun {
    readonly def: PlanDef;
    readonly opts: RunPlanOptions;
    /** A plan result's params: each phase's task and parsed params. */
    readonly params: PlanParams;
    readonly emit: (event: Record<string, unknown>) => void;
    readonly say: (msg: string) => void;
    /** The bank as last seen open in any state the plan or a phase read: item name -> count. */
    readonly bankSeen: BankMemory;
    /** The bank as first seen open: the bank the plan started with, for the result's bankDelta. */
    bankFirst: ReadonlyMap<string, number> | null = null;
    /** Whether a journal text changed (not a first sight) since the current phase run started. */
    journalChanged = false;
    /** Each quest's journal as last seen open in any state the plan or a phase read. */
    readonly journalSeen: JournalMemory;
    /** The Slayer task as last said in any state the plan or a phase read. */
    readonly slayerSeen: SlayerMemory;
    seen: BotWorldState | null = null;
    /** Game ticks since the plan started (a `ticks:` stop), summed over the states seen; a counter reset rebases. */
    planTicks = 0;
    lastPlanTick: number | null = null;
    /** Game ticks the kit fetch (a bank run outside the phase summaries) took: counted as bank time (lib/time-share.ts). */
    kitTicks = 0;
    readonly first: BotWorldState;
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
    /** What phases' `counts` have named, and how often (`PlanView.count`). */
    readonly counted = new Map<string, number>();
    count(name: string): number {
        return this.counted.get(name) ?? 0;
    }
    /** The last acting phase run (`TaskDef.observes` runs are not). */
    last: PlanView['last'] = null;
    /** The phase of the last phase run, of any task: the result's `lastStep`. */
    lastPhase: string | null = null;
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
        this.emit = event => sinks.event(event);
        this.say = msg => sinks.print(`[plan:${def.name}] ${msg}`);
        this.bankSeen = bankMemory();
        this.journalSeen = journalMemory(sight => {
            if (sight.changed) this.journalChanged = true;
            this.emit({ type: 'journal', ...sight });
        });
        this.slayerSeen = slayerMemory(change => this.emit({ type: 'slayer', ...change }));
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

/** Notes `s` as the plan's latest state, in its tick count and its bank, journal and Slayer memories; returns it. */
export function observe(run: PlanRun, s: BotWorldState): BotWorldState {
    if (run.lastPlanTick !== null) run.planTicks += Math.max(0, s.tick - run.lastPlanTick);
    run.lastPlanTick = s.tick;
    run.seen = s;
    run.bankSeen.observe(s);
    run.bankFirst ??= run.bankSeen.counts();
    run.journalSeen.observe(s);
    run.slayerSeen.observe(s);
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

/** What every phase run's executeTask gets; `extra` is what differs (the clock, the external stop, the carried item actions). */
export function phaseOptions(
    run: PlanRun,
    phaseRun: PhaseRun,
    rawParams: unknown,
    bank: ExecuteOptions['bank'],
    extra: Pick<ExecuteOptions, 'now' | 'externalStop' | 'carry'>,
): ExecuteOptions {
    const { botName, runId, tickRate, pathfinder } = run.opts;
    // The phase's driver, with every state it hands out observed for the bank and journal memories.
    const watched = (d: Driver): Driver => watchBank(d, { ...run.bankSeen, observe: s => observe(run, s) });
    return {
        driver: watched(phaseRun.driver),
        sinks: phaseRun.sinks,
        botName,
        runId: phaseRun.runId,
        logFile: phaseRun.logFile,
        rawParams,
        stops: [],
        partOf: runId,
        ...(tickRate && { tickRate }),
        ...extra,
        ...(pathfinder && { pathfinder }),
        ...(bank && { bank }),
    };
}

/** Closes a phase run. Never throws: a failed close is logged, so it can't replace the run's outcome or its error. */
export async function closeRun(run: PlanRun, name: string, phaseRun: PhaseRun): Promise<void> {
    try {
        await phaseRun.close?.();
    } catch (e) {
        run.emit({ type: 'close-error', phase: name, runId: phaseRun.runId, message: errMessage(e) });
        run.say(`phase ${name}: closing run ${phaseRun.runId} threw: ${errMessage(e)}`);
    }
}

/** The phase-end event of a run (per run, so a viewer can rate a phase while the plan runs). */
export function emitPhaseEnd(
    run: PlanRun,
    name: string,
    phaseRun: PhaseRun,
    result: TaskResult,
    startTick: number,
    onFail?: OnFailDecision,
): void {
    const endTick = phaseEndTick(run, startTick);
    run.emit({
        type: 'phase-end',
        phase: name,
        runId: phaseRun.runId,
        status: result.status,
        reason: result.reason,
        durationMs: result.durationMs,
        // Game ticks, which the wall clock above is not (a VM suspend stretches it): lib/time-share.ts counts these.
        ticks: endTick - startTick,
        tick: endTick,
        xpGained: result.xpGained,
        ...(onFail && { onFail }),
    });
}

/** The tick the latest state the plan saw is at, never before `startTick`. */
export const phaseEndTick = (run: PlanRun, startTick: number): number =>
    Math.max(startTick, (run.seen ?? run.first).tick);

/** The tick and tile a phase run starts at: what the watchdog's detour signal measures its leg from (lib/detour.ts). */
export const phaseStartAt = (s: BotWorldState): { tick: number; pos?: { x: number; z: number; level: number } } => ({
    tick: s.tick,
    ...(s.player && { pos: { x: s.player.worldX, z: s.player.worldZ, level: s.player.level } }),
});
