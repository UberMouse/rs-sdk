// The L2 time-share and detour figures of finished plan runs, read from their logs and the phase runs' recordings
// (`<runId>.ticks.ndjson.gz`, core/drivers/recording.ts): game ticks and positions as the bot lived them, which a log's
// wall-clock `t` is not (a VM suspend stretched one bank run to 5 hours of wall time for 96 ticks). A log written
// before phase-end carried `ticks` is measured from its recordings, one with neither falls back to its wall duration
// over the tick length and is marked inexact.
import type { BotWorldState } from '../../../sdk/types';
import { type Recording, StateDecoder } from '../../core/drivers/recording';
import {
    type DoneLeg,
    destinationOf,
    legRepeated,
    legVerdict,
    type LegEstimator,
    type LegVerdict,
    type Sample,
} from '../../lib/detour';
import type { LogEvent } from '../../lib/run-watchdog';
import { BASE_TICK_MS, logTickMs } from '../../lib/tick-rate';
import {
    addRun,
    emptyShare,
    travelBoundPhase,
    resultOf,
    runTicks,
    BANK_TASKS,
    TRAVEL_TASKS,
    type TimeShare,
} from '../../lib/time-share';

/** The recorded states are sampled this many ticks apart, as sparse as a live run's progress events (about 150). */
export const SAMPLE_EVERY_TICKS = 75;

export interface RecordedRun {
    /** Game ticks from the first state to the last. */
    ticks: number;
    samples: Sample[];
    first: BotWorldState | null;
}

/** A recording's states: first, last tick, and a sample every SAMPLE_EVERY_TICKS ticks (and the last). */
export function recordedRun(rec: Recording): RecordedRun {
    const dec = new StateDecoder();
    const samples: Sample[] = [];
    let first: BotWorldState | null = null;
    let last: Sample | null = null;
    let lastTick = -Infinity;
    let firstTick = 0;
    for (const r of rec.records) {
        if (r.k !== 'p') continue;
        const s = dec.decode(r.d, r.x);
        if (typeof s.tick !== 'number' || !s.player) continue;
        first ??= s;
        if (samples.length === 0) firstTick = s.tick;
        const sample = { tick: s.tick, x: s.player.worldX, z: s.player.worldZ, level: s.player.level };
        last = sample;
        if (s.tick - lastTick >= SAMPLE_EVERY_TICKS) {
            samples.push(sample);
            lastTick = s.tick;
        }
    }
    if (last && samples.at(-1)?.tick !== last.tick) samples.push(last);
    return { ticks: last ? last.tick - firstTick : 0, samples, first };
}

export interface PhaseLeg {
    phase: string;
    task: string;
    runId: string;
    ticks: number;
    from: Sample | null;
    verdict: LegVerdict | null;
}

export interface PlanReport {
    file: string;
    plan: string;
    bot: string;
    /** Phase-end events had `ticks`, or every phase run's recording was read: the figures are game ticks. */
    exact: boolean;
    total: ReturnType<typeof resultOf>;
    phases: { phase: string; task: string; runs: number; ticks: number; share: TimeShare; travelBound: boolean }[];
    legs: PhaseLeg[];
}

/**
 * One finished plan log's report. `recording(logFile)` gives a phase run's recording (null when missing),
 * `phaseParams(logFile)` the params its task log started with, `estimate` the route estimator for a state's account.
 */
export function planReport(
    file: string,
    events: LogEvent[],
    io: {
        recording(logFile: string): Recording | null;
        phaseParams(logFile: string): unknown;
        estimate(first: BotWorldState | null): LegEstimator;
    },
): PlanReport {
    const start = events.find(e => e.type === 'start');
    const tasks = new Map<string, string>();
    for (const p of (start?.phases as { phase: string; task: string }[] | undefined) ?? []) tasks.set(p.phase, p.task);
    const tickMs = logTickMs(events) ?? BASE_TICK_MS;
    const logFiles = new Map<string, string>();
    for (const e of events) if (e.type === 'phase-start') logFiles.set(String(e.runId), String(e.logFile));
    const share = emptyShare();
    const by = new Map<string, { phase: string; task: string; runs: number; ticks: number; share: TimeShare }>();
    const legs: PhaseLeg[] = [];
    const done: DoneLeg[] = [];
    let exact = true;
    for (const e of events) {
        if (e.type !== 'phase-end') continue;
        const phase = String(e.phase);
        const task = tasks.get(phase) ?? phase;
        const logFile = logFiles.get(String(e.runId));
        const rec = logFile ? io.recording(logFile) : null;
        // a recording that will not parse is a missing one: the run's ticks fall back to the wall clock
        let run: ReturnType<typeof recordedRun> | null = null;
        try {
            run = rec ? recordedRun(rec) : null;
        } catch {
            run = null;
        }
        let ticks: number;
        if (typeof e.ticks === 'number') ticks = e.ticks;
        else if (run) ticks = run.ticks;
        else {
            exact = false;
            ticks = runTicks(e, tickMs);
        }
        const r = { task, status: String(e.status), xpGained: e.xpGained, ticks };
        addRun(share, r);
        const p = by.get(phase) ?? { phase, task, runs: 0, ticks: 0, share: emptyShare() };
        p.runs++;
        p.ticks += ticks;
        addRun(p.share, r);
        by.set(phase, p);
        if (logFile && (TRAVEL_TASKS.has(task) || BANK_TASKS.has(task))) {
            const dest = destinationOf(task, io.phaseParams(logFile));
            const repeated = dest ? legRepeated(done, task, dest.to) : false;
            if (dest && e.status === 'done') done.push({ task, to: dest.to });
            if (run)
                legs.push({
                    phase,
                    task,
                    runId: String(e.runId),
                    ticks,
                    from: run.samples[0] ?? null,
                    verdict: dest
                        ? legVerdict(run.samples, dest.to, io.estimate(run.first), dest.tolerance, repeated)
                        : null,
                });
        }
    }
    const total = resultOf(share);
    return {
        file,
        plan: String(start?.plan ?? '?'),
        bot: String(start?.bot ?? '?'),
        exact,
        total,
        phases: [...by.values()].map(p => ({ ...p, travelBound: travelBoundPhase(p, total.total) })),
        legs,
    };
}
