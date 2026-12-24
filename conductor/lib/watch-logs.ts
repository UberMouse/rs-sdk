// Reads what the run watchdog's `check` (run-watchdog.ts) judges a plan run by, for both who call it: the run's own process
// (live-watchdog.ts) and one beside it (tools/watchdog.ts).
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dangerFinding, dangerLogFile, loadDangerSamples } from './danger-watch';
import type { PaceInput } from './leg-pace';
import { firstState, loadPace } from './leg-pace-logs';
import { loadLootSamples } from './loot-watch';
import { questProgress } from './quests';
import { bankedMeals } from './rest-watch';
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

type FromLogs = Pick<
    WatchdogInput,
    'events' | 'planFile' | 'phaseEvents' | 'loot' | 'danger' | 'bankFood' | 'pace' | 'history'
>;

/**
 * Reads plan runs' logs for `check`. One per watcher: it keeps what need not be read again. Each call begins a look, which reads
 * the history of all bots once, with the first run it is asked for.
 */
export function watchLogs(runsRoot: string): () => (planFile: string, events: LogEvent[]) => FromLogs {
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
    return () => {
        let history: HistoryEntry[] | undefined;
        return (planFile, events) => {
            const phaseFile = runningPhaseFile(events);
            const dangerFile = dangerLogFile(events);
            return {
                events,
                planFile,
                pace: paceOf(planFile, events),
                ...(phaseFile && { phaseEvents: readEvents(phaseFile), loot: loadLootSamples(phaseFile) }),
                ...(dangerFile && { danger: loadDangerSamples(dangerFile) }),
                bankFood: bankedMeals(join(dirname(planFile), 'bank.json'), id => {
                    const s = phaseFile === undefined ? undefined : firstState(phaseFile);
                    return s !== undefined && questProgress(s, id) === 'done';
                }),
                // after the samples: it takes the longest
                history: (history ??= loadHistory(runsRoot, finished)),
            };
        };
    };
}

/** The `danger` signal by itself, for the quick pass between two checks. The clock is read once the samples are. */
export function dangerNow(events: LogEvent[], now: () => number): Finding | null {
    const file = dangerLogFile(events);
    if (!file) return null;
    const samples = loadDangerSamples(file);
    return dangerFinding(events, samples, now());
}
