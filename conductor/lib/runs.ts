import {
    appendFileSync,
    closeSync,
    existsSync,
    fstatSync,
    openSync,
    readdirSync,
    readFileSync,
    readSync,
} from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { EmptyRecordingError, parseRecording, type Rec, recordingFile, StateDecoder } from '../core/drivers/recording';
import { REPO_ROOT } from './env';
import { tickMsOf, tickRateOf } from './tick-rate';
import type { TaskResult, TaskStatus } from './task';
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

/**
 * How a route run ended, as its RESULT said: a `route-end` event in the log of its last leg run (appendRouteEnd), since
 * the route has no log of its own. A route cut off before its RESULT (a crash, a hang killed hard) has none.
 */
export interface RouteEnd {
    status: string;
    /** The RESULT's `stop.kind` and `stop.reason`. */
    kind: string;
    reason: string;
}

export type TimedResult = TaskResult & { t: number; route?: RouteTag; routeEnd?: RouteEnd };

/** Appends the route's end (RouteEnd) to the log of its last leg run; none when no leg run opened a log. */
export function appendRouteEnd(
    result: { status: string; stop: { kind: string; reason: string }; legs: { logFile: string | null }[] },
    now: number = Date.now(),
): void {
    const file = result.legs.findLast(l => l.logFile !== null)?.logFile;
    if (!file) return;
    const end: RouteEnd = { status: result.status, kind: result.stop.kind, reason: result.stop.reason };
    appendFileSync(file, JSON.stringify({ t: now, type: 'route-end', ...end }) + '\n');
}

/** The event of a leg that is over although its plan's last run is on record as failed. */
export const LEG_MET = 'leg-met';
/** Appends that the leg of this log has met its goal, in a run that ended in a death. */
export const appendLegMet = (file: string, now: number = Date.now()): void =>
    appendFileSync(file, `${JSON.stringify({ t: now, type: LEG_MET })}\n`);

/** The event of a plan run that ended short of what a prep of its leg brings: the route fetches it and plays the leg on. */
export const LEG_REFILL = 'leg-refill';
export const appendLegRefill = (file: string, now: number = Date.now()): void =>
    appendFileSync(file, `${JSON.stringify({ t: now, type: LEG_REFILL })}\n`);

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

/**
 * The `result` events of one run log, in order, each with the log's `route-end` (as `routeEnd`) when it has one; lines
 * that do not parse are counted in `skipped`, not fatal.
 */
function readResultEvents(file: string): { events: Record<string, unknown>[]; skipped: number } {
    const events: Record<string, unknown>[] = [];
    let routeEnd: RouteEnd | undefined;
    let skipped = 0;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
        const isEnd = line.includes('"type":"route-end"');
        if (!isEnd && !line.includes('"type":"result"')) continue;
        try {
            const e = JSON.parse(line);
            if (e?.type === 'result') events.push(e);
            else if (e?.type === 'route-end')
                routeEnd = { status: String(e.status), kind: String(e.kind), reason: String(e.reason) };
        } catch {
            skipped++;
        }
    }
    return { events: routeEnd ? events.map(e => ({ ...e, routeEnd })) : events, skipped };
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

interface ResultFilter {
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

/** A route run's leg results, oldest first. */
interface RouteLegs {
    name: string;
    first: TimedResult;
    legs: TimedResult[];
}

/**
 * How the route run ended: its RouteEnd when its last leg's log has one; else (no RESULT: crashed, or still running)
 * a last leg that ended other than done ended it, and one that ended done is an `error` after it.
 */
function routeOutcome(last: TimedResult): { status: TaskStatus; reason: string } {
    const leg = last.route?.leg ?? '?';
    // a route's own status can also be `stopped` (RouteStatus), which stats counts as any other
    if (last.routeEnd)
        return { status: last.routeEnd.status as TaskStatus, reason: `${last.routeEnd.kind}: ${last.routeEnd.reason}` };
    if (last.status !== 'done') return { status: last.status, reason: `leg ${leg}: ${last.reason}` };
    return { status: 'error', reason: `route ended after leg ${leg} with no route RESULT` };
}

/**
 * One `route:<name>` result per route run (RouteTag.runId), from its legs' plan results: their game time, loops and
 * XP added up, its end from routeOutcome, its time, log and end position the last leg's. The rest of a plan result
 * (phases, inventory, screenshots) is not a route's and is left empty. The time between legs is in no leg, so it is
 * not counted.
 */
export function foldRoutes(results: TimedResult[]): TimedResult[] {
    const runs = new Map<string, RouteLegs>();
    for (const r of results) {
        if (r.partOf !== undefined || !r.route || typeof r.route.runId !== 'string') continue;
        const run = runs.get(r.route.runId);
        if (run) run.legs.push(r);
        else runs.set(r.route.runId, { name: r.route.name, first: r, legs: [r] });
    }
    return [...runs.entries()].map(([runId, { name, first, legs }]) => {
        legs.sort((a, b) => a.t - b.t);
        const last = legs.at(-1) ?? first;
        // Every leg's wall time is scaled to the first measured leg's tick length, so their sum holds in game time; a
        // leg that could not measure it ran at the others'.
        const tickMs = legs.map(tickMsOf).find(ms => ms !== undefined);
        const xpGained: Record<string, number> = {};
        const levelsGained: TaskResult['levelsGained'] = {};
        for (const l of legs) {
            for (const [k, n] of Object.entries(l.xpGained ?? {})) xpGained[k] = (xpGained[k] ?? 0) + n;
            for (const [k, lv] of Object.entries(l.levelsGained ?? {}))
                levelsGained[k] = { from: levelsGained[k]?.from ?? lv.from, to: lv.to };
        }
        return {
            t: last.t,
            task: `route:${name}`,
            bot: last.bot,
            runId,
            ...routeOutcome(last),
            params: {},
            durationMs: legs.reduce((sum, l) => sum + (l.durationMs * (tickMs ?? 1)) / (tickMsOf(l) ?? tickMs ?? 1), 0),
            ...tickRateOf(tickMs),
            // one leg played otherwise is enough for the whole to compare with neither kind
            ...(legs.some(l => l.tickEnd !== undefined) && { tickEnd: legs.every(l => l.tickEnd) }),
            ...(legs.some(l => l.prayersPaired === false) && { prayersPaired: false }),
            loops: legs.reduce((sum, l) => sum + (l.loops ?? 0), 0),
            stepRuns: {},
            lastStep: null,
            xpGained,
            levelsGained,
            inventoryDelta: {},
            finalPos: last.finalPos,
            hp: last.hp,
            inCombat: last.inCombat,
            screenshots: [],
            logFile: last.logFile,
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
