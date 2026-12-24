// Reads what the run watchdog's `check` (run-watchdog.ts) judges a plan run by, for both who call it: the run's own process
// (live-watchdog.ts) and one beside it (tools/watchdog.ts).
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { dangerFinding, dangerLogFile, loadDangerSamples } from './danger-watch';
import type { PaceInput } from './leg-pace';
import { loadPace } from './leg-pace-logs';
import { loadLootSamples } from './loot-watch';
import { lastPhaseEvent, type LogEvent, PLAN_LOG, readEvents } from './run-logs';
import { type Finding, type HistoryEntry, historyOf, type WatchdogInput } from './run-watchdog';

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
            files = readdirSync(dir).filter(f => PLAN_LOG.test(f));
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

/** The log of the phase that runs now. */
export function runningPhaseFile(events: readonly LogEvent[]): string | undefined {
    const last = lastPhaseEvent(events);
    return last?.type === 'phase-start' ? String(last.logFile) : undefined;
}

type FromLogs = Pick<WatchdogInput, 'events' | 'planFile' | 'phaseEvents' | 'loot' | 'danger' | 'pace' | 'history'>;

/** Reads a plan run's logs for `check`. One per watcher: it keeps what need not be read again. */
export function watchLogs(runsRoot: string): (planFile: string, events: LogEvent[]) => FromLogs {
    const finished = new Map<string, HistoryEntry[]>();
    const paces = new Map<string, PaceInput>();
    const paceOf = (planFile: string, events: LogEvent[]): PaceInput => {
        const known = paces.get(planFile);
        // the first recording is a few seconds behind the run's start
        if (known && !known.guessed) return known;
        const pace = loadPace(planFile, events);
        paces.set(planFile, pace);
        return pace;
    };
    return (planFile, events) => {
        const phaseFile = runningPhaseFile(events);
        const dangerFile = dangerLogFile(events);
        return {
            events,
            planFile,
            pace: paceOf(planFile, events),
            history: loadHistory(runsRoot, finished),
            ...(phaseFile && { phaseEvents: readEvents(phaseFile), loot: loadLootSamples(phaseFile) }),
            ...(dangerFile && { danger: loadDangerSamples(dangerFile) }),
        };
    };
}

/** The `danger` signal by itself, for the quick pass between two checks. */
export function dangerNow(events: LogEvent[], now: number): Finding | null {
    const file = dangerLogFile(events);
    return file ? dangerFinding(events, loadDangerSamples(file), now) : null;
}
