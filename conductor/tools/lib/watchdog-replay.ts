// The run watchdog's checks re-run over finished plan logs, as the live watchdog would have run them (a check every
// minute of the run, the running phase's task log as it stood then), with the current code: what it would say about
// past runs, scored by the verdicts runners journaled on its alarms. For tools/watchdog-replay.ts. Pure: the caller
// reads the files.
import { lastPhaseEvent, type LogEvent } from '../../lib/run-logs';
import { check, type HistoryEntry, type Signal } from '../../lib/run-watchdog';
import { basename } from 'node:path';
import { dangerLogFile, type DangerSample } from '../../lib/danger-watch';
import type { PaceInput } from '../../lib/leg-pace';
import type { MethodRate } from '../../lib/run-rate';
import type { LootSamples } from '../../lib/loot-watch';
import type { LegEstimator } from '../../lib/detour';
import { ALARM_VERDICTS } from '../../lib/journal';

/** How often the live watchdog checks (lib/live-watchdog.ts): the replay checks as often. */
export const REPLAY_STEP_MS = 60_000;

export interface ReplayedFinding {
    signal: Signal;
    key: string;
    /** Wall ms from the plan's start to the first check that found it. */
    afterMs: number;
    /** The client's tick count as the logs had it then. */
    tick?: number;
    evidence: string;
}

export interface ReplayedRun {
    runId: string;
    status: string;
    durationMs: number;
    findings: ReplayedFinding[];
}

export interface ReplayInput {
    /** The plan log's events, its result included. */
    events: LogEvent[];
    /** A phase's task log by its `logFile` path; undefined when it is missing. */
    phaseLog(file: string): LogEvent[] | undefined;
    planFile: string;
    /** A phase's wanted ground items per tick by its `logFile` path (lib/loot-watch.ts); undefined when it has no recording. */
    lootOf?(file: string): LootSamples | undefined;
    /** A phase's HP, pack and combat per tick by its `logFile` path (lib/danger-watch.ts); undefined when it has no recording. */
    dangerOf?(file: string): DangerSample[] | undefined;
    /** Finished phase runs of the plan logs that ended before this one began. */
    history: HistoryEntry[];
    /** What the run is held to (lib/leg-pace-logs.ts `loadPace`), and its method's measured rate. */
    pace?: PaceInput;
    methodRate?: MethodRate;
    /** The detour signal's route estimator, given the pack of the latest selection. */
    estimate?: (pack: Record<string, number>) => LegEstimator;
    stepMs?: number;
}

/** The findings of a plan run, each at the first check that found it, up to its log's end; null for an empty log. */
export function replayRun(input: ReplayInput): ReplayedRun | null {
    const { events } = input;
    const result = events.find(e => e.type === 'result');
    const start = events[0];
    if (!start) return null;
    const end = result?.t ?? events.at(-1)!.t;
    const step = input.stepMs ?? REPLAY_STEP_MS;
    const found = new Map<string, ReplayedFinding>();
    for (let now = start.t + step; now < end; now += step) {
        const before = events.filter(e => e.t <= now);
        const last = lastPhaseEvent(before);
        const phaseEvents = last?.type === 'phase-start' ? input.phaseLog(String(last.logFile)) : undefined;
        const loot = last?.type === 'phase-start' ? input.lootOf?.(String(last.logFile)) : undefined;
        const dangerFile = dangerLogFile(before);
        const danger = dangerFile ? input.dangerOf?.(dangerFile) : undefined;
        const pack = (before.findLast(e => e.type === 'select' && e.inventory)?.inventory ?? {}) as Record<
            string,
            number
        >;
        const seenTick = (list: readonly LogEvent[] | undefined) =>
            list?.findLast(e => e.t <= now && typeof e.tick === 'number')?.tick as number | undefined;
        const tick = seenTick(phaseEvents) ?? seenTick(before);
        for (const f of check({
            events,
            ...(phaseEvents && { phaseEvents }),
            ...(loot && { loot }),
            ...(danger && { danger }),
            ...(input.pace && { pace: input.pace }),
            ...(input.methodRate && { methodRate: input.methodRate }),
            planFile: input.planFile,
            history: input.history,
            ...(input.estimate && { estimate: input.estimate(pack) }),
            now,
        }))
            if (!found.has(f.key))
                found.set(f.key, {
                    signal: f.signal,
                    key: f.key,
                    afterMs: now - start.t,
                    ...(tick !== undefined && { tick }),
                    evidence: f.evidence,
                });
    }
    return {
        // an older log's result names no run: its file does
        runId: typeof result?.runId === 'string' ? result.runId : basename(input.planFile).replace(/\.ndjson$/, ''),
        status: String(result?.status ?? 'open'),
        durationMs: end - start.t,
        findings: [...found.values()],
    };
}

/** The overrun baseline of a run that began at `t`: the finished phase runs of logs that began before it. */
export function historyBefore(
    logs: readonly { startedAt: number; history: HistoryEntry[] }[],
    t: number,
): HistoryEntry[] {
    return logs.filter(l => l.startedAt < t).flatMap(l => l.history);
}

type Verdict = (typeof ALARM_VERDICTS)[number];

/** The `alarm` lines of a journal's text; later lines win for the same run and signal. */
export function alarmVerdicts(journalText: string): Map<string, Verdict> {
    const out = new Map<string, Verdict>();
    for (const line of journalText.split('\n')) {
        if (!line.includes('"alarm"')) continue;
        try {
            const j = JSON.parse(line) as Record<string, unknown>;
            const verdict = ALARM_VERDICTS.find(v => v === j.verdict);
            if (j.kind !== 'alarm' || !verdict) continue;
            out.set(`${String(j.run)}|${String(j.signal)}`, verdict);
        } catch {
            // a torn line
        }
    }
    return out;
}

/** Per signal: runs it fired in, and how many of those a verdict called real or false. */
export interface SignalScore {
    signal: string;
    fired: number;
    real: number;
    false: number;
    unjudged: number;
}

export function scoreSignals(runs: readonly ReplayedRun[], verdicts: ReadonlyMap<string, string>): SignalScore[] {
    const by = new Map<string, SignalScore>();
    for (const r of runs)
        for (const signal of new Set(r.findings.map(f => f.signal))) {
            const s = by.get(signal) ?? { signal, fired: 0, real: 0, false: 0, unjudged: 0 };
            s.fired++;
            const v = verdicts.get(`${r.runId}|${signal}`);
            if (v === 'real') s.real++;
            else if (v === 'false') s.false++;
            else s.unjudged++;
            by.set(signal, s);
        }
    return [...by.values()].sort((a, b) => b.fired - a.fired);
}
