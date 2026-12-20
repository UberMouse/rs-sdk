// What the tools that read `conductor/runs/<bot>/` share: the log names, an NDJSON parser, and the checks on the
// process a log or pidfile names.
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
