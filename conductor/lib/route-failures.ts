// The routes' repeat-failure ledger, conductor/runs/<bot>/route-failures.json: each route's LegFailure records by row
// name, so a route rerun as it is refuses a leg that failed the same way REPEAT_FAILURES times (lib/leg-failures.ts). It
// outlives the process on purpose: the task-runner reruns a failed route with the identical command.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { TASKS_DIR } from './catalog';
import { REPO_ROOT } from './env';
import { type FailureLedger, type LegFailure } from './leg-failures';
import { type Leg, type LegSpec, legTarget } from './route';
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

/** The new login a leg was granted never came (the bot could not be logged out): it has it still. */
export function giveLoginBack(path: string, route: string, leg: string): void {
    const ledger = routeFailureLedger(path, route);
    const { relogged, ...rest } = ledger.records[leg] ?? {};
    if (relogged) void ledger.set(leg, rest as LegFailure);
}

/** What every leg may run besides its own file, under conductor/. */
const SHARED_CODE = ['actions', 'core', 'lib', 'plans/lib', 'tasks'];

/** A hash of the code under `dirs`: file names and texts. */
export function codeHash(dirs: readonly string[]): string {
    const hash = createHash('sha256');
    for (const dir of dirs)
        for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort())
            if (f.endsWith('.ts')) hash.update(`${f}\0`).update(readFileSync(join(dir, f)));
    return hash.digest('hex').slice(0, 16);
}

/** The folders a route's process loads its code from. */
export const ROUTE_CODE_DIRS: readonly string[] = ['actions', 'core', 'lib', 'plans', 'routes', 'tasks'].map(d =>
    join(REPO_ROOT, 'conductor', d),
);

let shared: string | undefined;
/**
 * The shared code's hash, taken once a process. A route asks for it as it starts: a failure hours later is that code's,
 * whatever the files say by then.
 */
export const sharedCode = (): string => (shared ??= codeHash(SHARED_CODE.map(d => join(REPO_ROOT, 'conductor', d))));

/**
 * RouteDeps.fingerprintOf: a hash of what a leg or prep runs, so an edit to it gives the leg a fresh try. `source` is
 * a plan or draft leg's file text; a task leg's is its catalog file's (conductor/tasks/<task>.ts). Its route-file
 * fields count too (task, params, maxTicks, the `requires` keys, the prep names), so a fix to the route unblocks it, and
 * so does the shared `code`: most repairs are made in a task or a library, not in the plan that failed.
 * Throws when it has no file text to hash (runRoute warns, rather than block on params alone).
 */
export function legFingerprint(
    spec: LegSpec & Pick<Leg, 'requires' | 'prep'>,
    source: string | undefined,
    tasksDir = TASKS_DIR,
    code = sharedCode(),
): string {
    let text = source;
    if (text === undefined && spec.task) {
        const file = join(tasksDir, `${spec.task.name}.ts`);
        if (existsSync(file)) text = readFileSync(file, 'utf8');
    }
    if (text === undefined) throw new Error(`no file text for "${legTarget(spec)}" to fingerprint`);
    const fields = {
        code,
        task: spec.task?.name ?? null,
        params: spec.params ?? null,
        maxTicks: spec.maxTicks ?? null,
        requires: Object.keys(spec.requires ?? {}).sort(),
        prep: (spec.prep ?? []).map(p => p.name),
    };
    return createHash('sha256').update(text).update('\0').update(JSON.stringify(fields)).digest('hex').slice(0, 16);
}
