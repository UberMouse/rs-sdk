// The routes' repeat-failure ledger, conductor/runs/<bot>/route-failures.json: each route's LegFailure records by row
// name, so a route rerun as it is refuses a leg that failed the same way REPEAT_FAILURES times (lib/route.ts). It
// outlives the process on purpose: the task-runner reruns a failed route with the identical command.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { TASKS_DIR } from './catalog';
import type { FailureLedger, LegFailure, LegSpec } from './route';
import { runsDir } from './run-cli';
import { errMessage } from './util';

/** What the file holds: route name, then row name, to its record. */
export type RouteFailuresFile = Record<string, Record<string, LegFailure>>;

export const routeFailuresPath = (bot: string): string => join(runsDir(bot), 'route-failures.json');

/** Where a write goes before its rename: the same directory, as a rename across file systems is not atomic. */
export const routeFailuresTemp = (path: string): string => `${path}.tmp`;

/** The file's records; a missing file is empty, an unreadable one empty with the reason (`warning`). */
export function readRouteFailures(path: string): { file: RouteFailuresFile; warning?: string } {
    if (!existsSync(path)) return { file: {} };
    try {
        const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
            throw new Error('not a JSON object');
        return { file: parsed as RouteFailuresFile };
    } catch (e) {
        return { file: {}, warning: `${path}: ${errMessage(e)} (taken as empty)` };
    }
}

/**
 * Replaces the file whole: the JSON goes to a temp file that is then renamed over it, so a reader sees the previous
 * ledger or this one, never part of one. Throws when it cannot (runRoute keeps that as a warning).
 */
export function writeRouteFailures(path: string, file: RouteFailuresFile): void {
    const tmp = routeFailuresTemp(path);
    mkdirSync(dirname(path), { recursive: true });
    try {
        writeFileSync(tmp, `${JSON.stringify(file, null, 1)}\n`);
        renameSync(tmp, path);
    } catch (e) {
        try {
            rmSync(tmp, { force: true });
        } catch {
            // the write's own error is the one to report
        }
        throw e;
    }
}

/**
 * One route's ledger over the file: its records as read now, and a `set` that re-reads the file (keeping the other
 * routes' records) and writes it with the row's record replaced, stamped `lastAt`.
 */
export function routeFailureLedger(path: string, route: string): FailureLedger {
    const { file, warning } = readRouteFailures(path);
    return {
        records: file[route] ?? {},
        ...(warning !== undefined && { readWarning: warning }),
        set(row, record) {
            // a corrupt file is replaced: it was already warned at the read, and holds nothing to keep
            const now = readRouteFailures(path).file;
            const mine = { ...now[route] };
            // wall clock on purpose: bookkeeping for a reader, the route compares counts and fingerprints only
            if (record) mine[row] = { ...record, lastAt: new Date().toISOString() };
            else delete mine[row];
            if (Object.keys(mine).length) now[route] = mine;
            else delete now[route];
            writeRouteFailures(path, now);
        },
    };
}

/**
 * RouteDeps.fingerprintOf: a hash of what a leg or prep runs, so an edit to it gives the leg a fresh try. `source` is
 * a plan or draft leg's file text; a task leg's is its catalog file's (conductor/tasks/<task>.ts). `params` count too.
 */
export function legFingerprint(spec: LegSpec, source: string | undefined, tasksDir = TASKS_DIR): string {
    let text = source;
    if (text === undefined && spec.task) {
        const file = join(tasksDir, `${spec.task.name}.ts`);
        text = existsSync(file) ? readFileSync(file, 'utf8') : `task:${spec.task.name}`;
    }
    return createHash('sha256')
        .update(text ?? '')
        .update('\0')
        .update(JSON.stringify(spec.params ?? null))
        .digest('hex')
        .slice(0, 16);
}
