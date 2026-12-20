// The run watchdog inside `run-task.ts --plan`: the same checks as `tools/watchdog.ts --watch` (lib/run-watchdog.ts),
// run on the plan's own log while it is written. A finding prints its WATCHDOG line once, goes to the plan log as a
// `watchdog` event and into the RESULT's `watchdog` array. The external tool stays for what needs another process:
// the digest and exit-3 check-in for a runner Claude, and a crash of this process itself.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, historyOf, lastPhaseEvent, parseNdjson, type HistoryEntry, type LogEvent } from './run-watchdog';
import { errMessage } from './util';

/** How often the live watchdog checks the plan's log (wall clock, as the external tool's --interval). */
export const LIVE_WATCHDOG_INTERVAL_MS = 60_000;

/** The events of an ndjson log; none for a file that is missing or being rewritten. */
export function readEvents(file: string): LogEvent[] {
    try {
        return parseNdjson(readFileSync(file, 'utf8'));
    } catch {
        return [];
    }
}

/**
 * Finished phase runs of every plan log of every bot under `runsRoot` (`conductor/runs`), for the overrun baseline.
 * `cache` holds finished logs by file, so each is read once; a log still being written is read again next time.
 */
export function loadHistory(runsRoot: string, cache: Map<string, HistoryEntry[]>): HistoryEntry[] {
    if (!existsSync(runsRoot)) return [];
    for (const bot of readdirSync(runsRoot)) {
        const dir = join(runsRoot, bot);
        let files: string[];
        try {
            files = readdirSync(dir).filter(f => /-plan-.*\.ndjson$/.test(f));
        } catch {
            continue;
        }
        for (const f of files) {
            const file = join(dir, f);
            if (cache.has(file)) continue;
            const events = readEvents(file);
            if (events.some(e => e.type === 'result')) cache.set(file, historyOf(file, events));
        }
    }
    return [...cache.values()].flat();
}

export interface LiveWatchdogOptions {
    bot: string;
    /** The plan's log file, written as the run goes. */
    planFile: string;
    /** `conductor/runs`: the other runs' logs, for the overrun baseline. */
    runsRoot: string;
    /** Prints a finding's WATCHDOG line. */
    print(line: string): void;
    /** Writes a finding to the plan's log. */
    log(event: Record<string, unknown>): void;
    intervalMs?: number;
    now?: () => number;
}

export interface LiveWatchdog {
    /** Checks now; returns the findings new since the last check. */
    tick(): string[];
    /** One last check, stops the timer, and returns every WATCHDOG line of the run. */
    finish(): string[];
    /** The lines so far. */
    lines(): readonly string[];
}

/** Starts the watchdog on a plan's log. A failed check is reported once as a stderr line and never ends the run. */
export function startLiveWatchdog(o: LiveWatchdogOptions): LiveWatchdog {
    const now = o.now ?? Date.now;
    const seen = new Set<string>();
    const lines: string[] = [];
    const cache = new Map<string, HistoryEntry[]>();
    let broken = false;

    const tick = (): string[] => {
        const fresh: string[] = [];
        try {
            const events = readEvents(o.planFile);
            const last = lastPhaseEvent(events);
            const phaseFile = last?.type === 'phase-start' ? String(last.logFile) : undefined;
            const findings = check({
                events,
                ...(phaseFile && { phaseEvents: readEvents(phaseFile) }),
                planFile: o.planFile,
                history: loadHistory(o.runsRoot, cache),
                now: now(),
            });
            for (const f of findings) {
                if (seen.has(f.key)) continue;
                seen.add(f.key);
                const line = `WATCHDOG ${o.bot} ${f.signal} ${f.plan} ${f.evidence}`;
                lines.push(line);
                fresh.push(line);
                o.print(line);
                o.log({ type: 'watchdog', signal: f.signal, key: f.key, line });
            }
        } catch (e) {
            if (!broken) console.error(`run-task: watchdog check failed: ${errMessage(e)}`);
            broken = true;
        }
        return fresh;
    };

    const timer = setInterval(tick, o.intervalMs ?? LIVE_WATCHDOG_INTERVAL_MS);
    timer.unref();
    return {
        tick,
        lines: () => lines,
        finish: () => {
            clearInterval(timer);
            tick();
            return [...lines];
        },
    };
}
