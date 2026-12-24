// What only a watcher in another process (tools/watchdog.ts) asks of a plan run beside the checks of run-watchdog.ts: whether
// it still lives, that it crashed, and the evidence whoever is woken reads first.
import { clock, durationText, gainedText, type LogEvent, xpGainedOf } from './run-logs';
import { signatureOf } from './run-signals';
import type { Finding } from './run-watchdog';

/** Phase runs shown in the evidence block. */
const EVIDENCE_RUNS = 6;

/**
 * What whoever is woken by a finding reads first: the logs' paths, the last phase runs with their durations and
 * reasons, and the progress signatures in the order the plan saw them (a repeat is not listed again).
 */
export function evidenceBlock(events: LogEvent[], files: { plan?: string; phase?: string }): string[] {
    const lines = [`  plan log:  ${files.plan ?? '?'}`, `  phase log: ${files.phase ?? '(none: between phases)'}`];
    const ends = events.filter(e => e.type === 'phase-end').slice(-EVIDENCE_RUNS);
    lines.push(`  last ${ends.length} phase runs:`);
    for (const e of ends) {
        const xp = gainedText(xpGainedOf(e));
        lines.push(
            `    ${clock(e.t)} ${String(e.phase)} ${String(e.status)} ${durationText(Number(e.durationMs) || 0)}${xp ? ` [${xp}]` : ''}: ${String(e.reason ?? '').slice(0, 120)}`,
        );
    }
    lines.push('  progress signatures, in order seen:');
    const seen = new Set<string>();
    for (const e of events)
        if (e.type === 'select') {
            const sig = signatureOf(e);
            if (sig !== null && !seen.has(sig)) {
                seen.add(sig);
                lines.push(`    ${clock(e.t)} ${sig.slice(0, 160)}`);
            }
        }
    if (seen.size === 0) lines.push('    (the plan declares none and its until reads nothing)');
    return lines;
}

/** A log with no pid counts as live when it was written to this recently. */
export const LIVE_LOG_MS = 10 * 60_000;
/**
 * A run whose process died without a result is reported as crashed while its log is this fresh, and only when this
 * watcher saw it happen; an older one is history.
 */
export const CRASH_REPORT_MS = 30 * 60_000;
/** With --exit-on-finding: how long to wait for a bot's plan run to appear before it counts as having none. */
export const NO_RUN_GRACE_MS = 2 * 60_000;

/** `live`: still running. `finished`: has a result. `crashed`: its process died with no result, lately. `stale`: neither (old). */
export type RunStatus = 'live' | 'finished' | 'crashed' | 'stale';

/**
 * What a plan log's state is, from its events, its writer's pid (when the log names one) and how long ago it was written.
 * `witnessed`: this watcher saw the run live, or the log was written after the watcher started. A deliberate stop
 * (SIGINT, a kill before connect) leaves the same log as a crash, so a dead pid no watcher saw die is `stale`.
 */
export function runStatus(
    events: LogEvent[],
    pid: unknown,
    pidAlive: boolean,
    logAgeMs: number,
    witnessed: boolean,
): RunStatus {
    if (events.some(e => e.type === 'result')) return 'finished';
    if (typeof pid !== 'number') return logAgeMs < LIVE_LOG_MS ? 'live' : 'stale';
    if (pidAlive) return 'live';
    return witnessed && logAgeMs < CRASH_REPORT_MS ? 'crashed' : 'stale';
}

/** Whether a process's command line (NUL-separated, as /proc gives it) is a run-task.ts run of this bot. */
export const isRunTaskOf = (cmdline: string, bot: string): boolean =>
    cmdline.includes('run-task.ts') && cmdline.split('\0').includes(bot);

/** The finding for a run whose process died with no result. It rides the `idle` signal, so its line fits the format. */
export function crashFinding(events: LogEvent[], pid: number): Finding {
    const plan = String(events.find(e => e.type === 'start')?.plan ?? '?');
    const last = events.at(-1)?.t ?? 0;
    const at = new Date(last).toISOString();
    return {
        signal: 'idle',
        plan,
        key: `crashed:${pid}`,
        evidence: `process ${pid} died without a result (last event ${at})`,
        detail: { pid, lastEventAt: at, crashed: true },
    };
}

/**
 * Whether `--exit-on-finding` may exit 0: no run is live now, every bot has been seen live (and has ended) or has had
 * the grace period to start one. One bot ending while another has not started yet is not the end.
 */
export function mayExitClean(a: {
    bots: string[];
    live: ReadonlySet<string>;
    seenLive: ReadonlySet<string>;
    startedAt: number;
    now: number;
}): boolean {
    if (a.live.size > 0) return false;
    return a.bots.every(b => a.seenLive.has(b) || a.now - a.startedAt > NO_RUN_GRACE_MS);
}
