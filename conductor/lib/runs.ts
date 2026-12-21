import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { EmptyRecordingError, parseRecording, type Rec, recordingFile, StateDecoder } from '../core/drivers/recording';
import { REPO_ROOT } from './env';
import { tickMsOf } from './tick-rate';
import type { TaskResult } from './task';
import { errMessage } from './util';

/**
 * The route a plan run was a leg of (run-task.ts --route, lib/plan-leg.ts): on its log's `source` and `result` events.
 * A route has no log of its own, so its legs' results are all a reader has of it (foldRoutes).
 */
export interface RouteTag {
    /** The route's name; its folded result's task is `route:<name>`. */
    name: string;
    /** One per run-task.ts --route process: every leg (and prep) that process ran shares it. */
    runId: string;
    /** The leg's row name in the route RESULT (RouteLegRow.leg): `<leg>/<prep>` for a prep. */
    leg: string;
}

export type TimedResult = TaskResult & { t: number; route?: RouteTag };

/** The fields stats and the conductor read; anything else on a result line is trusted to follow the TaskResult shape. */
function isTimedResult(e: unknown): e is TimedResult {
    if (!e || typeof e !== 'object') return false;
    const r = e as Record<string, unknown>;
    return (
        typeof r.t === 'number' &&
        typeof r.task === 'string' &&
        typeof r.status === 'string' &&
        typeof r.reason === 'string' &&
        typeof r.durationMs === 'number' &&
        (r.xpGained === undefined || (!!r.xpGained && typeof r.xpGained === 'object'))
    );
}

/** The `result` events of one run log, in order; lines that do not parse are counted in `skipped`, not fatal. */
function readResultEvents(file: string): { events: Record<string, unknown>[]; skipped: number } {
    const events: Record<string, unknown>[] = [];
    let skipped = 0;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!line.includes('"type":"result"')) continue;
        try {
            const e = JSON.parse(line);
            if (e && e.type === 'result') events.push(e);
        } catch {
            skipped++;
        }
    }
    return { events, skipped };
}

/** The first `result` event of a run log, or undefined when it has none (a run cut off before its result). */
export function readResultEvent(file: string): Record<string, unknown> | undefined {
    return readResultEvents(file).events[0];
}

/**
 * Every `result` event in <root>/conductor/runs/<bot>/*.ndjson (root: this checkout), oldest first; unparseable or
 * malformed lines are counted, not fatal.
 */
export function loadResults(botName: string, root: string = REPO_ROOT): { results: TimedResult[]; skipped: number } {
    const dir = join(root, 'conductor/runs', botName);
    const results: TimedResult[] = [];
    let skipped = 0;
    if (!existsSync(dir)) return { results, skipped };
    for (const file of readdirSync(dir).filter(name => name.endsWith('.ndjson'))) {
        const read = readResultEvents(join(dir, file));
        skipped += read.skipped;
        for (const e of read.events) {
            if (isTimedResult(e)) results.push(e);
            else skipped++;
        }
    }
    return { results: results.sort((a, b) => a.t - b.t), skipped };
}

export interface ResultFilter {
    /** Only results logged at or after this time (ms since the epoch). */
    since?: number;
    /** Only this task's results; a plan's is `plan:<name>`. */
    task?: string;
    /** Include the phase runs of plans (results with `partOf`), and with `routes` the legs of routes. */
    phases?: boolean;
    /** Count each route run once, as `route:<name>` (foldRoutes), in place of its legs' plan results. */
    routes?: boolean;
}

/**
 * The results a reader counts. A plan's result already adds up its phases' runs, so by default its
 * phase runs (`partOf`) are left out and the plan counts once, as `plan:<name>`.
 */
export function selectResults(results: TimedResult[], f: ResultFilter = {}): TimedResult[] {
    const counted = f.routes
        ? [...results.filter(r => f.phases || r.route === undefined), ...foldRoutes(results)].sort((a, b) => a.t - b.t)
        : results;
    return counted.filter(
        r =>
            (f.phases || r.partOf === undefined) &&
            (f.since === undefined || r.t >= f.since) &&
            (f.task === undefined || r.task === f.task),
    );
}

/**
 * One `route:<name>` result per route run (RouteTag.runId), from its legs' plan results: their game time and XP added
 * up, its status, reason, time and other fields the last leg's. The time between legs is in no leg, so it is not
 * counted.
 */
export function foldRoutes(results: TimedResult[]): TimedResult[] {
    const runs = new Map<string, TimedResult[]>();
    for (const r of results) {
        if (r.partOf !== undefined || typeof r.route?.runId !== 'string') continue;
        runs.set(r.route.runId, [...(runs.get(r.route.runId) ?? []), r]);
    }
    return [...runs.entries()].map(([runId, legs]) => {
        legs.sort((a, b) => a.t - b.t);
        const last = legs.at(-1)!;
        // one process, one server: the legs share a tick length, but a sum in game time holds either way
        const tickMs = tickMsOf(legs[0]);
        const xpGained: Record<string, number> = {};
        const levelsGained: TaskResult['levelsGained'] = {};
        for (const l of legs) {
            for (const [k, n] of Object.entries(l.xpGained ?? {})) xpGained[k] = (xpGained[k] ?? 0) + n;
            for (const [k, lv] of Object.entries(l.levelsGained ?? {}))
                levelsGained[k] = { from: levelsGained[k]?.from ?? lv.from, to: lv.to };
        }
        const { route: _leg, ...end } = last;
        return {
            ...end,
            task: `route:${last.route!.name}`,
            runId,
            params: {},
            durationMs: legs.reduce((sum, l) => sum + (l.durationMs * tickMs) / tickMsOf(l), 0),
            ...(legs[0]!.tickMs !== undefined && { tickMs }),
            ...(legs.some(l => l.tickMsAssumed) && { tickMsAssumed: true as const }),
            loops: legs.reduce((sum, l) => sum + (l.loops ?? 0), 0),
            xpGained,
            levelsGained,
        };
    });
}

/** Bytes of a recording read first for its opening state; doubled until the state is in them. */
const START_PREFIX_BYTES = 64 * 1024;

/**
 * The state a run started on: the first state its recording (next to its log) holds, or undefined when it has no
 * recording or the recording no state. Reads only as much of the file as that state needs (a cut gzip stream reads up
 * to its last whole line, as a killed run's recording does).
 */
export function readStartState(logFile: string): BotWorldState | undefined {
    const file = recordingFile(logFile);
    if (!existsSync(file)) return undefined;
    const fd = openSync(file, 'r');
    try {
        const size = fstatSync(fd).size;
        for (let n = START_PREFIX_BYTES; ; n *= 2) {
            const bytes = Buffer.alloc(Math.min(n, size));
            readSync(fd, bytes, 0, bytes.length, 0);
            const whole = bytes.length >= size;
            let records: Rec[];
            try {
                records = parseRecording(bytes).records;
            } catch (e) {
                // A prefix that ends inside the header line holds no whole line yet: read more. Any other error (an
                // empty file, another recording version) is the whole file's, so it is not read further.
                if (!whole && e instanceof EmptyRecordingError) continue;
                throw e;
            }
            const first = records.find(r => r.k === 'p');
            if (first) return new StateDecoder().decode(first.d, first.x);
            if (whole) return undefined;
        }
    } catch (e) {
        throw new Error(`can't read the start of ${file}: ${errMessage(e)}`, { cause: e });
    } finally {
        closeSync(fd);
    }
}
