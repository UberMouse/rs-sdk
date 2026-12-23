// A bot's run logs as the tools that read a whole account's runs want them: in the order they were played, each phase run
// with the plan, leg and process it is of (tools/overhead.ts, tools/long-walks.ts).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { PLAN_LOG } from '../../lib/run-logs';
import { parseNdjson } from '../../lib/run-watchdog';

export type LogRow = Record<string, unknown>;
export interface RunLog {
    id: string;
    file: string;
    isPlan: boolean;
    /** When the file was made. */
    made: number;
    events: LogRow[];
}

/** A copied folder's files are all born at the copy, and keep when they were last written if it was asked to. */
const madeAt = (file: string) => {
    const { birthtimeMs, mtimeMs } = statSync(file);
    return Math.min(birthtimeMs, mtimeMs);
};

/**
 * The logs in `dir` made between the two times, by when they were made: a fast stack's names run on its own clock, which
 * may start again.
 */
export const readLogs = (dir: string, since: number, until: number): RunLog[] =>
    readdirSync(dir)
        .filter(f => /^\d{4}-.*\.ndjson$/.test(f))
        .map(f => ({
            id: basename(f, '.ndjson'),
            file: join(dir, f),
            isPlan: PLAN_LOG.test(f),
            made: madeAt(join(dir, f)),
        }))
        .filter(l => l.made >= since && l.made <= until)
        .map(l => ({ ...l, events: parseNdjson(readFileSync(l.file, 'utf8')) as unknown as LogRow[] }))
        .sort((a, b) => a.made - b.made);

const sourceOf = (l: RunLog): LogRow | undefined => l.events.find(e => e.type === 'source');
export const pidOf = (l: RunLog): number | null => {
    const pid = sourceOf(l)?.pid;
    return typeof pid === 'number' ? pid : null;
};

export interface PhaseOf {
    plan: { id: string; phase: string; leg: string };
    pid: number | null;
}
/** Phase run id -> the plan run it is of, and its process. */
export function phasesOf(logs: readonly RunLog[]): Map<string, PhaseOf> {
    const phases = new Map<string, PhaseOf>();
    for (const l of logs.filter(p => p.isPlan)) {
        const route = sourceOf(l)?.route as { leg?: string } | undefined;
        const leg = route?.leg ?? l.id.replace(/^.*?-plan-/, '');
        for (const e of l.events)
            if (e.type === 'phase-start' && typeof e.runId === 'string')
                phases.set(e.runId, { plan: { id: l.id, phase: String(e.phase), leg }, pid: pidOf(l) });
    }
    return phases;
}
