// What everything that reads `conductor/runs/<bot>/` shares: the logs' names, their events, how a line says a time or a gain,
// and the checks on the process a log or pidfile names.
import { readFileSync } from 'node:fs';

/** A plan's log, `<fileStamp>-plan-<name>.ndjson` (plan names are `[a-z0-9-]+`); group 1 is its runId. */
export const PLAN_LOG = /^(.+-plan-[a-z0-9-]+)\.ndjson$/;
/** A task run's log, `<fileStamp>-<task>.ndjson`: a phase of a plan's, or a run of its own; group 1 is its runId. */
export const TASK_LOG = /^(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-z0-9-]+)\.ndjson$/;

/**
 * Parses NDJSON into the objects `keep` accepts, skipping blank lines, malformed lines (one still being written)
 * and lines that are not JSON objects.
 */
export function parseNdjson<T>(text: string, keep: (e: Record<string, unknown>) => boolean): T[] {
    const out: T[] = [];
    for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
            const e: unknown = JSON.parse(line);
            if (e && typeof e === 'object' && !Array.isArray(e) && keep(e as Record<string, unknown>)) out.push(e as T);
        } catch {
            // malformed: skipped
        }
    }
    return out;
}

/** One log line, as the engine wrote it. */
export interface LogEvent {
    /** Wall clock, ms. */
    t: number;
    type: string;
    [k: string]: unknown;
}

/** A log's events: its JSON lines that carry a numeric `t`. */
export const parseEvents = (text: string): LogEvent[] => parseNdjson<LogEvent>(text, e => typeof e.t === 'number');

/** The events of a log file; none for one that is missing or being rewritten. */
export function readEvents(file: string): LogEvent[] {
    try {
        return parseEvents(readFileSync(file, 'utf8'));
    } catch {
        return [];
    }
}

/** The last phase-start or phase-end of a plan log: a start means that phase is running. */
export const lastPhaseEvent = (events: readonly LogEvent[]): LogEvent | undefined =>
    events.findLast(e => e.type === 'phase-start' || e.type === 'phase-end');

/** The phases a plan log's `start` lists. */
export const phasesOf = (events: readonly LogEvent[]): { phase: string; task: string; params?: unknown }[] =>
    (events.find(e => e.type === 'start')?.phases as { phase: string; task: string }[] | undefined) ?? [];

/** Phase name -> task name, of a plan log. */
export const tasksOf = (events: readonly LogEvent[]): Map<string, string> =>
    new Map(phasesOf(events).map(p => [p.phase, p.task]));

/** A phase-end's XP by skill. */
export const xpGainedOf = (e: LogEvent): Record<string, number> => (e.xpGained ?? {}) as Record<string, number>;

/** `{ Fishing: 4500 }` as `Fishing +4500`, and back. */
export const gainedText = (xp: Readonly<Record<string, number>>): string =>
    Object.entries(xp)
        .map(([k, v]) => `${k} +${v}`)
        .join(', ');
export function parseGained(text: unknown): Record<string, number> {
    const out: Record<string, number> = {};
    for (const part of String(text ?? '').split(', ')) {
        const m = /^(.+) \+(\d+)$/.exec(part);
        if (m) out[m[1]!] = Number(m[2]);
    }
    return out;
}

/** `90s`, `13m`. */
export function durationText(ms: number): string {
    const s = Math.round(ms / 1000);
    return s < 120 ? `${s}s` : `${Math.round(s / 60)}m`;
}
/** `13:59`, UTC. */
export const clock = (t: number): string => new Date(t).toISOString().slice(11, 16);

/** The raw `/proc/<pid>/cmdline` (arguments NUL-separated), or null when there is no such process to read. */
export function readCmdline(pid: number): string | null {
    try {
        return readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    } catch {
        return null;
    }
}

/** Whether a process `pid` exists (signal 0), including one of another user's. */
export function pidAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        // EPERM: it exists, under another user.
        return (e as NodeJS.ErrnoException).code === 'EPERM';
    }
}
