// tools/leg-replay.ts without its effects on the game: which legs an account's `before-<leg>` saves name and what each
// took then, which of them main has changed since, one replay pass, and the table.
//
// Run file names and stamps come from a clock that may be virtual, so nothing here orders or dates by them: the file
// mtimes (the kernel's) say which runs followed a save and which commits came after it. A copy of a run dir must keep
// them (`cp -a`, `rsync -a`).
import { playedAs } from '../../lib/client-settings';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import type { Leg, LegSpec } from '../../lib/route';
import type { RouteResult } from '../../lib/route-result';
import { parseNdjson, PLAN_LOG } from '../../lib/run-logs';
import { FILE_STAMP_PREFIX } from '../../lib/util';
import { beforeLabel, isLegLabel, LEG_LABEL_PREFIX } from './leg-saves';

export type Mode = ReturnType<typeof playedAs> | 'mixed';

/** A `before-<leg>` save: `label` is the leg's name as the file has it. */
export interface LegSave {
    label: string;
    file: string;
    path: string;
    mtimeMs: number;
}

/** The leg saves in `<runDir>/saves`, the newest per leg, in the order the legs were entered. `pick`: label -> stamp. */
export function legSaves(runDir: string, pick: ReadonlyMap<string, string> = new Map()): LegSave[] {
    const dir = join(runDir, 'saves');
    if (!existsSync(dir)) return [];
    const newest = new Map<string, LegSave>();
    for (const file of readdirSync(dir).sort()) {
        const name = file.replace(FILE_STAMP_PREFIX, '').replace(/\.sav$/, '');
        if (!file.endsWith('.sav') || !isLegLabel(name)) continue;
        const label = name.slice(LEG_LABEL_PREFIX.length);
        const wanted = pick.get(label);
        if (wanted !== undefined && !file.startsWith(wanted)) continue;
        const path = join(dir, file);
        const mtimeMs = statSync(path).mtimeMs;
        const held = newest.get(label);
        if (!held || mtimeMs >= held.mtimeMs) newest.set(label, { label, file, path, mtimeMs });
    }
    return [...newest.values()].sort((a, b) => a.mtimeMs - b.mtimeMs);
}

/** One plan run of a leg or of its prep, from its log. */
export interface PlanRun {
    /** The leg's label (beforeLabel without the prefix). */
    label: string;
    prep: boolean;
    mtimeMs: number;
    /** Undefined when the log has no result (killed with nothing written, or still running). */
    status?: string;
    ticks?: number;
    mode: Mode;
}

const labelFor = (leg: string): string => beforeLabel(leg).slice(LEG_LABEL_PREFIX.length);

/** Every route leg's plan run in a bot's run dir. */
export function planRuns(runDir: string): PlanRun[] {
    const out: PlanRun[] = [];
    for (const file of existsSync(runDir) ? readdirSync(runDir) : []) {
        if (!PLAN_LOG.test(file)) continue;
        const path = join(runDir, file);
        const lines = parseNdjson<Record<string, any>>(readFileSync(path, 'utf8'), e =>
            ['source', 'start', 'result', 'phase-start', 'route-end'].includes(e.type as string),
        );
        const leg: unknown = lines.map(l => l.route?.leg).find(l => typeof l === 'string');
        if (typeof leg !== 'string') continue;
        const [name, prep] = leg.split('/');
        const start = lines.find(l => l.type === 'start');
        const result = lines.findLast(l => l.type === 'result');
        const ticks: unknown = result?.timeShare?.total;
        out.push({
            label: labelFor(name!),
            prep: prep !== undefined,
            mtimeMs: statSync(path).mtimeMs,
            ...(result && { status: String(result.status) }),
            ...(typeof ticks === 'number' && { ticks }),
            mode: playedAs({ ...start, ...result }),
        });
    }
    return out.sort((a, b) => a.mtimeMs - b.mtimeMs);
}

/**
 * What a leg took when it was last played. `ticks` are the leg's own plan in its runs that ended done: what the code
 * costs. `extra` is the rest since the save, its failed or unfinished runs and its preps.
 */
export interface Was {
    ticks: number | null;
    extra: number | null;
    /** The last leg run's (a prep's when the leg never started). */
    status: string;
    runs: number;
    /** Leg runs that did not end done: a done run after one may have resumed with part of the work behind it. */
    failed: number;
    mode: Mode | null;
}

const sumTicks = (runs: readonly PlanRun[]): number | null =>
    runs.every(r => r.ticks !== undefined) ? runs.reduce((n, r) => n + r.ticks!, 0) : null;

export function thenOf(save: LegSave, runs: readonly PlanRun[]): Was {
    const mine = runs.filter(r => r.label === save.label && r.mtimeMs >= save.mtimeMs);
    if (!mine.length) return { ticks: null, extra: null, status: 'no run found', runs: 0, failed: 0, mode: null };
    const own = mine.filter(r => !r.prep);
    const done = own.filter(r => r.status === 'done');
    const last = own.at(-1) ?? mine.at(-1)!;
    const modes = new Set((done.length ? done : mine).map(r => r.mode));
    return {
        ticks: done.length ? sumTicks(done) : null,
        extra: sumTicks(mine.filter(r => !done.includes(r))),
        // a prep that ended done says nothing about its leg
        status: last.prep && last.status === 'done' ? 'leg not started' : (last.status ?? 'unfinished'),
        // a prep is part of the one attempt
        runs: own.length,
        failed: own.length - done.length,
        mode: modes.size === 1 ? [...modes][0]! : 'mixed',
    };
}

/** A leg of a route file under conductor/routes/. */
export interface RouteLeg {
    routeFile: string;
    leg: Leg;
}

const routeRank = (f: string) => (/^ironman-\d/.test(f) ? 0 : f === 'ironman.ts' ? 1 : 2);

/** The route files in the order a leg name is looked up: the Iron Man parts, the whole route, then any other. */
export function routeFileOrder(files: readonly string[]): string[] {
    return files.filter(f => f.endsWith('.ts')).sort((a, b) => routeRank(a) - routeRank(b) || a.localeCompare(b));
}

/** label -> the first route (in `routes`' order) with a leg of that name. */
export function legIndex(routes: readonly { file: string; legs: Leg[] }[]): Map<string, RouteLeg> {
    const out = new Map<string, RouteLeg>();
    for (const r of routes)
        for (const leg of r.legs) {
            const label = labelFor(leg.name);
            if (!out.has(label)) out.set(label, { routeFile: r.file, leg });
        }
    return out;
}

/** The source of a route of just `found`'s leg, preps and maxTicks included, for `run-task.ts --route`. */
export const oneLegRoute = (found: RouteLeg, root: string): string =>
    `// Written by conductor/tools/leg-replay.ts.\n` +
    `import { defineRoute } from ${JSON.stringify(join(root, 'conductor/lib/route'))};\n` +
    `import route from ${JSON.stringify(found.routeFile)};\n\n` +
    `export default defineRoute({\n` +
    `    name: ${JSON.stringify(`leg-replay-${found.leg.name}`)},\n` +
    `    legs: route.legs.filter(l => l.name === ${JSON.stringify(found.leg.name)}),\n` +
    `});\n`;

/** The files a leg's code starts from: its plan, draft or task, its preps', and for a task leg the route file. */
export function legEntries(found: RouteLeg, root: string): string[] {
    const of = (spec: LegSpec): string[] => {
        if (spec.plan !== undefined) return [join(root, 'conductor/plans', `${spec.plan}.ts`)];
        if (spec.draft !== undefined) return [resolve(root, spec.draft)];
        return spec.task ? [join(root, 'conductor/tasks', `${spec.task.name}.ts`), found.routeFile] : [];
    };
    return [...new Set([found.leg, ...(found.leg.prep ?? [])].flatMap(of))];
}

const transpiler = new Bun.Transpiler({ loader: 'ts' });

/** The file an import names, for this repo's own code (relative, or `@conductor/`); null for anything else. */
function importedFile(from: string, spec: string, root: string): string | null {
    const base = spec.startsWith('@conductor/')
        ? join(root, 'conductor', spec.slice('@conductor/'.length))
        : spec.startsWith('.')
          ? resolve(dirname(from), spec)
          : null;
    if (base === null) return null;
    return [base, `${base}.ts`, join(base, 'index.ts')].find(p => existsSync(p) && statSync(p).isFile()) ?? null;
}

/** The conductor files `entries` reach by import (type-only imports left out), as paths relative to `root`. */
export function reachedFiles(entries: readonly string[], root: string, cache = new Map<string, string[]>()): string[] {
    const seen = new Set<string>();
    const todo = entries.filter(existsSync);
    while (todo.length) {
        const file = todo.pop()!;
        if (seen.has(file)) continue;
        seen.add(file);
        let next = cache.get(file);
        if (!next) {
            next = transpiler
                .scanImports(readFileSync(file, 'utf8'))
                .map(i => importedFile(file, i.path, root))
                .filter((f): f is string => f !== null && f.startsWith(join(root, 'conductor/')));
            cache.set(file, next);
        }
        todo.push(...next);
    }
    return [...seen].map(f => relative(root, f)).sort();
}

export interface Commit {
    hash: string;
    /** Committer time: when it landed on the branch. */
    timeMs: number;
    files: string[];
}

/** The `git log` format parseLog reads, with `--name-only`. */
export const LOG_FORMAT = '--format=%x01%h %ct';

export function parseLog(text: string): Commit[] {
    return text
        .split('\x01')
        .filter(Boolean)
        .map(block => {
            const [head, ...files] = block.split('\n').filter(Boolean);
            const [hash, seconds] = head!.split(' ');
            return { hash: hash!, timeMs: Number(seconds) * 1000, files };
        });
}

/**
 * The commits since a leg was played that touched what it runs, each in the first group it fits: `plan` the files the
 * leg starts from (legEntries), `task` other plan and task files it reaches, `shared` the rest (actions, lib, core).
 */
export interface Changes {
    plan: string[];
    task: string[];
    shared: string[];
}

const isPlanOrTask = (file: string) => /^conductor\/(plans|tasks)\//.test(file);

export function changesSince(
    commits: readonly Commit[],
    reached: readonly string[],
    entries: readonly string[],
    sinceMs: number,
): Changes {
    const all = new Set(reached);
    const own = new Set(entries);
    const out: Changes = { plan: [], task: [], shared: [] };
    for (const c of commits) {
        if (c.timeMs <= sinceMs) continue;
        const hit = c.files.filter(f => all.has(f));
        if (!hit.length) continue;
        (hit.some(f => own.has(f)) ? out.plan : hit.some(isPlanOrTask) ? out.task : out.shared).push(c.hash);
    }
    return out;
}

const changeCount = (c: Changes) => c.plan.length + c.task.length + c.shared.length;

export interface LegPlanned {
    save: LegSave;
    was: Was;
    /** Absent when no route under conductor/routes/ has a leg of the save's name. */
    found?: RouteLeg;
    changes: Changes;
}

/** `--changed` calls a change wide when at least this share of the route legs count as changed. */
export const WIDE_CHANGE_SHARE = 0.8;

/**
 * The legs of a pass, in the order the account played them. With `changed`, only those with a commit since (and those
 * with no route leg, which cannot be told), ranked by the commits to their own plan files, then to other plans and tasks.
 */
export function selectLegs(legs: readonly LegPlanned[], changed: boolean): { legs: LegPlanned[]; notes: string[] } {
    if (!changed) return { legs: [...legs], notes: [] };
    const routed = legs.filter(l => l.found);
    const hit = routed.filter(l => changeCount(l.changes) > 0);
    const notes: string[] = [];
    if (routed.length && hit.length >= WIDE_CHANGE_SHARE * routed.length)
        notes.push(
            `${hit.length} of ${routed.length} route legs count as changed: shared files (actions, lib, core, common tasks) ` +
                `reach nearly every plan. ${hit.filter(l => l.changes.plan.length > 0).length} have a commit to their own ` +
                `plan; legs are ranked by those, then by commits to other plans and tasks they reach`,
        );
    const ranked = [...hit].sort(
        (a, b) => b.changes.plan.length - a.changes.plan.length || b.changes.task.length - a.changes.task.length,
    );
    return { legs: [...ranked, ...legs.filter(l => !l.found)], notes };
}

/** What one replay of a leg measured. */
export interface Now {
    /** The leg's own plan. */
    ticks: number | null;
    /** Its preps. */
    prepTicks: number;
    status: string;
    mode: Mode | null;
    tickMs?: number;
    xp: Record<string, number>;
    deaths: number | null;
    lowestHp: number | null;
    /** Game ticks the run spent outside the leg's own rows: the route's bank open before it. */
    outsideTicks: number;
    reason: string;
    /** The plan logs of its runs, for the vitals. */
    logFiles: string[];
}

/** A route RESULT of a one-leg route as a Now, the vitals not yet read. */
export function nowOf(result: RouteResult): Now {
    const ran = result.legs.filter(r => r.status !== 'skipped');
    const sum = (rows: typeof ran) => rows.reduce((n, r) => n + (r.timeShare?.total ?? r.ticks), 0);
    // a prep's row is named <leg>/<prep>
    const own = ran.filter(r => !r.leg.includes('/'));
    const xp: Record<string, number> = {};
    for (const r of ran) for (const [k, v] of Object.entries(r.xpGained)) xp[k] = (xp[k] ?? 0) + v;
    const done = result.stop.kind === 'complete';
    return {
        ticks: own.length ? sum(own) : null,
        prepTicks: sum(ran.filter(r => !own.includes(r))),
        status: done ? (ran.length ? 'done' : 'until already met') : result.stop.kind,
        mode: playedAs(result),
        ...(result.tickMs !== undefined && { tickMs: result.tickMs }),
        xp,
        deaths: null,
        lowestHp: null,
        outsideTicks: Math.max(0, result.ticks - ran.reduce((n, r) => n + r.ticks, 0)),
        reason: done ? '' : result.stop.reason,
        logFiles: ran.flatMap(r => (r.logFile ? [r.logFile] : [])),
    };
}

export const failedNow = (reason: string): Now => ({
    ticks: null,
    prepTicks: 0,
    status: 'replay-error',
    mode: null,
    xp: {},
    deaths: null,
    lowestHp: null,
    outsideTicks: 0,
    reason,
    logFiles: [],
});

export interface Row extends LegPlanned {
    /** Absent in a dry run and for a save with no route leg. */
    now?: Now;
}

/** Replays every leg with a route leg, one after another; one that throws is its own failed row. */
export async function replayPass(
    legs: readonly LegPlanned[],
    deps: {
        replay(leg: LegPlanned & { found: RouteLeg }): Promise<Now>;
        onRow?(row: Row): void;
        stopped?(): boolean;
    },
): Promise<Row[]> {
    const rows: Row[] = [];
    for (const l of legs) {
        if (!l.found || deps.stopped?.()) {
            rows.push({ ...l });
            continue;
        }
        let now: Now;
        try {
            now = await deps.replay({ ...l, found: l.found });
        } catch (e) {
            now = failedNow(e instanceof Error ? e.message : String(e));
        }
        const row = { ...l, now };
        rows.push(row);
        deps.onRow?.(row);
    }
    return rows;
}

/** Faster ticks than this do not carry over to 400 ms (conductor/docs/tick-transfer.md). */
const MIN_TICK_MS = 100;

export const regressed = (r: Row): boolean =>
    r.was.status === 'done' && !!r.now && r.now.status !== 'done' && r.now.status !== 'until already met';

/** `now - then` in ticks, or why the two cannot be compared. */
export function difference(r: Row): number | string {
    if (!r.now) return '-';
    if (r.was.status !== 'done' || r.now.status !== 'done') return '-';
    if (r.was.ticks === null || r.now.ticks === null) return '-';
    if (r.now.tickMs !== undefined && r.now.tickMs < MIN_TICK_MS) return `${r.now.tickMs} ms ticks`;
    return r.now.ticks - r.was.ticks;
}

/** The two sides ran in different client publish modes: the difference is the mode's change too. */
export const modeChanged = (r: Row): boolean => !!r.now && r.was.mode !== r.now.mode;

export interface Totals {
    legs: number;
    was: number;
    now: number;
    difference: number;
}

/** The sum over the legs whose two sides compare; `sameMode` leaves out those whose publish mode changed. */
export function totals(rows: readonly Row[], sameMode = false): Totals {
    const t = { legs: 0, was: 0, now: 0, difference: 0 };
    for (const r of rows) {
        const d = difference(r);
        if (typeof d !== 'number' || (sameMode && modeChanged(r))) continue;
        t.legs++;
        t.was += r.was.ticks!;
        t.now += r.now!.ticks!;
        t.difference += d;
    }
    return t;
}

/** The rows as they are listed: the legs that fail now but passed then first, else as they were run. */
export const listed = (rows: readonly Row[]): Row[] => [...rows.filter(regressed), ...rows.filter(r => !regressed(r))];

const SHOWN_COMMITS = 4;

function commitsCell(r: Row): string {
    if (!r.found) return '-';
    const { plan, task, shared } = r.changes;
    const more = plan.length > SHOWN_COMMITS ? `+${plan.length - SHOWN_COMMITS}` : '';
    const counts = [task.length ? `${task.length} task` : '', shared.length ? `${shared.length} shared` : ''];
    const rest = counts.filter(Boolean).join(', ');
    return [...plan.slice(0, SHOWN_COMMITS), more, rest && `(${rest})`].filter(Boolean).join(' ') || 'none';
}

function statusCell(r: Row): string {
    const before = r.was.runs > 1 ? `${r.was.status} (${r.was.runs} runs)` : r.was.status;
    if (!r.found) return `no route leg; then ${before}`;
    if (!r.now) return `then ${before}`;
    const outside = r.now.outsideTicks > 0 ? ` (+${r.now.outsideTicks} ticks before the leg)` : '';
    return `${regressed(r) ? 'REGRESSED ' : ''}${before} -> ${r.now.status}${outside}`;
}

const signed = (n: number | string) => (typeof n === 'number' && n > 0 ? `+${n}` : String(n));

export function formatTable(rows: readonly Row[], notes: readonly string[] = []): string {
    const head = [
        'leg',
        'plan then',
        'plan now',
        'difference',
        'then fails+preps',
        'preps now',
        'status',
        'mode then/now',
        'deaths',
        'low hp',
        'xp',
    ];
    const body = listed(rows).map(r => [
        r.save.label,
        String(r.was.ticks ?? '-'),
        String(r.now?.ticks ?? '-'),
        signed(difference(r)) +
            (typeof difference(r) === 'number' && modeChanged(r) ? ' (mode changed too)' : '') +
            (typeof difference(r) === 'number' && r.was.failed > 0 ? ' *' : ''),
        String(r.was.extra ?? '-'),
        String(r.now?.prepTicks ?? '-'),
        statusCell(r),
        `${r.was.mode ?? '-'}/${r.now?.mode ?? '-'}`,
        String(r.now?.deaths ?? '-'),
        String(r.now?.lowestHp ?? '-'),
        r.now ? String(Object.values(r.now.xp).reduce((n, v) => n + v, 0)) : '-',
        commitsCell(r),
    ]);
    const table = [[...head, 'commits since'], ...body];
    const widths = table[0]!.map((_, i) => Math.max(...table.map(row => row[i]!.length)));
    const lines = table.map(row =>
        row
            .map((cell, i) => cell.padEnd(widths[i]!))
            .join(' | ')
            .trimEnd(),
    );
    for (const [label, t] of [
        ['same mode', totals(rows, true)],
        ['all', totals(rows)],
    ] as const)
        lines.push(`sum, ${label} (${t.legs} legs): then ${t.was}, now ${t.now}, difference ${signed(t.difference)}`);
    const compared = rows.filter(r => typeof difference(r) === 'number');
    lines.push(
        `outside those sums, same legs: then fails+preps ${compared.reduce((n, r) => n + (r.was.extra ?? 0), 0)}, ` +
            `preps now ${compared.reduce((n, r) => n + r.now!.prepTicks, 0)}`,
    );
    if (compared.some(r => r.was.failed > 0))
        lines.push('* a run failed first then: the done run may have resumed with part of the work behind it');
    for (const r of listed(rows)) if (r.now?.reason) lines.push(`${r.save.label}: ${r.now.reason}`);
    return [...notes, ...lines].join('\n');
}
