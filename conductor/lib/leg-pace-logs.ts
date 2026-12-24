// The files behind lib/leg-pace.ts: what the account had when a plan run began, and the leg's tries before it. Read once per plan
// run, at its first check.
import type { BotWorldState } from '../../sdk/types';
import { closeSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { constants, gunzipSync } from 'node:zlib';
import { recordingFile } from '../core/drivers/recording';
import { legRuns, type Mark, marksOf, PACE_REFERENCE, type PaceInput, routeOf, type Task } from './leg-pace';
import { type LogEvent, parseEvents, PLAN_LOG, xpGainedOf } from './run-logs';
import { LEG_MET } from './runs';
import { BASE_TICK_MS, logTickMs } from './tick-rate';

/** The first state is whole in this much of a recording (compressed): some 20 KB of text. */
const FIRST_STATE_BYTES = 32 * 1024;

/** The first state of a phase's recording; undefined while there is none to read. */
export function firstState(phaseLogFile: string): BotWorldState | undefined {
    let fd: number | undefined;
    try {
        fd = openSync(recordingFile(phaseLogFile), 'r');
        const buf = Buffer.alloc(FIRST_STATE_BYTES);
        const n = readSync(fd, buf, 0, FIRST_STATE_BYTES, 0);
        const text = gunzipSync(buf.subarray(0, n), { finishFlush: constants.Z_SYNC_FLUSH }).toString('utf8');
        // the last line may be cut off
        for (const line of text.split('\n').slice(0, -1)) {
            const { d } = JSON.parse(line) as { d?: BotWorldState };
            // none are listed yet just after a login
            if (d?.skills?.some(k => k.experience > 0)) return d;
        }
    } catch {
        // no recording, or nothing whole in it yet
    } finally {
        if (fd !== undefined) closeSync(fd);
    }
    return undefined;
}

/** The XP by skill in it. */
const firstXp = (phaseLogFile: string): Record<string, number> | undefined => {
    const s = firstState(phaseLogFile);
    return s && Object.fromEntries(s.skills.map(k => [k.name, k.experience]));
};

/** Lines worth parsing: a plan's log holds megabytes of selections. */
const WANTED = /"type":"(start|source|phase-start|phase-end|slayer|watchdog|result|leg-met|leg-refill)"/;
export const paceEvents = (text: string): LogEvent[] =>
    parseEvents(
        text
            .split('\n')
            .filter(l => WANTED.test(l.slice(0, 80)))
            .join('\n'),
    );

export const progressOf = (text: string): LogEvent[] =>
    parseEvents(
        text
            .split('\n')
            .filter(l => l.slice(0, 80).includes('"type":"progress"'))
            .join('\n'),
    );

const read = (file: string): LogEvent[] => {
    try {
        return paceEvents(readFileSync(file, 'utf8'));
    } catch {
        return [];
    }
};

/** A phase log named in a plan log, beside it: a run's folder may have been moved since. */
export const besidePlan = (planFile: string, phaseLog: unknown): string =>
    join(dirname(planFile), basename(String(phaseLog)));

const ofRoute = (events: readonly LogEvent[], key: 'leg' | 'name'): string | undefined => {
    const route = events.find(e => e.type === 'source')?.route as Record<string, unknown> | undefined;
    const value = route?.[key];
    return typeof value === 'string' ? value : undefined;
};
export const legOf = (events: readonly LogEvent[]): string | undefined => ofRoute(events, 'leg');
export const routeNameOf = (events: readonly LogEvent[]): string | undefined => ofRoute(events, 'name');

/** The phase runs looked at for a recording. */
const FIRST_RUNS = 5;
/** The XP at the start of a plan run, by its first phase run with a recording that can be read, less what those before it gained. */
export function startXpOf(planFile: string, events: readonly LogEvent[]): Record<string, number> | undefined {
    const gained: Record<string, number> = {};
    let runs = 0;
    for (const e of events)
        if (e.type === 'phase-start') {
            const xp = firstXp(besidePlan(planFile, e.logFile));
            if (xp) return Object.fromEntries(Object.entries(xp).map(([k, v]) => [k, v - (gained[k] ?? 0)]));
            if (++runs === FIRST_RUNS) return undefined;
        } else if (e.type === 'phase-end')
            for (const [k, v] of Object.entries(xpGainedOf(e))) gained[k] = (gained[k] ?? 0) + v;
    return undefined;
}

/** A killed run is taken to have played on for at most this long after its last report: they come every 30 s, some 75 ticks. */
const TAIL_TICKS = 90;
/** The reports of the phase run a log ends in, and one more for the time until the run was killed; none where no phase was running. */
export function openReports(planFile: string, events: readonly LogEvent[]): LogEvent[] {
    const open = events.findLast(e => e.type === 'phase-start' || e.type === 'phase-end');
    if (open?.type !== 'phase-start') return [];
    let reports: LogEvent[] = [];
    try {
        reports = progressOf(readFileSync(besidePlan(planFile, open.logFile), 'utf8'));
    } catch {
        // its log is gone: the time until the end is still known
    }
    const last = reports.findLast(e => typeof e.tick === 'number') ?? open;
    const end = events.at(-1)!;
    if (end.type !== 'result' || typeof last.tick !== 'number') return reports;
    const more = Math.min(TAIL_TICKS, Math.floor((end.t - last.t) / (logTickMs(events) ?? BASE_TICK_MS)));
    if (!(more > 0)) return reports;
    return [...reports, { t: end.t, type: 'progress', tick: last.tick + more, gained: last.gained }];
}

/** What tools/load.ts and `save.ts restore` leave in the bot's `saves/`: the account was another one from then on. */
const LOADED = /^(.+)-(loaded|pre-load|pre-restore)\.sav$/;
/** The file stamps at which a save was put in the account's place. */
function loadsOf(dir: string): string[] {
    try {
        return readdirSync(join(dir, 'saves')).flatMap(f => LOADED.exec(f)?.[1] ?? []);
    } catch {
        return [];
    }
}

/** A run of a leg's plan. */
export interface LoggedTry {
    file: string;
    events: LogEvent[];
    /** The account's XP at its start; undefined where no phase run of it was recorded. */
    xp: Record<string, number> | undefined;
}

/** The account's XP at the end of a run that began with `xp`; what it gained where that is not known. */
const endXp = (file: string, events: readonly LogEvent[], xp: Record<string, number> = {}): Record<string, number> =>
    marksOf(events, openReports(file, events), { tick: 0, xp, away: 0, edge: true }).marks.at(-1)!.xp;

/**
 * The leg's tries since it was last done, before the one in `planFile`, which began with `startXp`. One of another life ends the
 * count, as no time between the two was played: a save was loaded after it, the clock of the logs went back, or it had or made
 * more XP in a skill than the account began the next one with (where that is known), as XP never falls.
 */
export function triesOf(
    planFile: string,
    own: readonly LogEvent[],
    leg: string,
    startXp: Record<string, number> | undefined,
): LoggedTry[] {
    const dir = dirname(planFile);
    const name = basename(planFile).replace(/^.*?-plan-/, '-plan-');
    const tries: LoggedTry[] = [];
    const route = routeOf(routeNameOf(own));
    const loads = loadsOf(dir);
    /** What the try after began with, as far as it is known, when, and in which file. */
    let now = startXp;
    let began = own[0]?.t ?? Infinity;
    let next = basename(planFile);
    for (const f of readdirSync(dir)
        .filter(x => PLAN_LOG.test(x) && x.endsWith(name) && x < basename(planFile))
        .sort()
        .toReversed()) {
        const file = join(dir, f);
        const events = read(file);
        if (legOf(events) !== leg || routeOf(routeNameOf(events)) !== route) continue;
        if (events.some(e => (e.type === 'result' && e.status === 'done') || e.type === LEG_MET)) break;
        const xp = startXpOf(file, events);
        const had = Object.entries(endXp(file, events, xp));
        const isOther =
            loads.some(at => at > f && at < next) ||
            (events[0]?.t ?? 0) > began ||
            (now !== undefined && had.some(([k, n]) => n > (now![k] ?? 0)));
        if (isOther) break;
        now = xp ?? now;
        began = events[0]?.t ?? began;
        next = f;
        tries.unshift({ file, events, xp });
    }
    return tries;
}

/**
 * The marks of the leg's tries, one after another, and what their watchdogs said. A try whose XP is not known goes on from the end
 * of the one before it (the first ones from the first XP known, less what they made): its time counts all the same, as a leg that is started again and
 * again has no other tries.
 */
function triesBefore(
    planFile: string,
    own: readonly LogEvent[],
    leg: string,
    startXp: Record<string, number> | undefined,
): Pick<PaceInput, 'before' | 'open' | 'said'> {
    const tries = triesOf(planFile, own, leg, startXp);
    if (tries.length === 0) return {};
    let marks: Mark[] = [];
    let open: Task | undefined;
    const first = { ...(tries.find(t => t.xp)?.xp ?? startXp) };
    for (const { file, events, xp } of tries) {
        if (xp) break;
        for (const [k, n] of Object.entries(endXp(file, events))) if (first[k] !== undefined) first[k] -= n;
    }
    for (const { file, events, xp } of tries) {
        const at = marks.length;
        const last = marks.at(-1);
        const from = { tick: last?.tick ?? 0, xp: xp ?? last?.xp ?? first, away: last?.away ?? 0, edge: true };
        const it = marksOf(events, openReports(file, events), from);
        marks = [...marks, ...it.marks];
        const task = it.tasks.at(-1);
        // one that goes on from the try before began there
        const same = it.tasks.length === 1 && open?.kind === task?.kind && (task?.kills ?? 0) <= (open?.kills ?? 0);
        if (task && !same) open = { ...task, from: at + task.from };
    }
    const said = tries.flatMap(t => t.events.filter(e => e.type === 'watchdog').map(e => String(e.key)));
    return { before: marks, ...(open?.kind && { open }), said: new Set(said) };
}

/** The runs of a plan looked through for what they said of it: they are read anew at each start. */
const LOOK_BACK = 40;
/** The `unmeasured` lines the last runs of this plan have said, whatever leg it stood before. */
function unmeasuredSaid(planFile: string): string[] {
    const name = basename(planFile).replace(/^.*?-plan-/, '-plan-');
    return readdirSync(dirname(planFile))
        .filter(f => PLAN_LOG.test(f) && f.endsWith(name) && f < basename(planFile))
        .sort()
        .slice(-LOOK_BACK)
        .flatMap(f => read(join(dirname(planFile), f)))
        .flatMap(e => (e.type === 'watchdog' && e.signal === 'unmeasured' ? [String(e.key)] : []));
}

/**
 * What `check` needs to hold a plan run to its pace. Where its own start is not recorded, it goes on from the try before; with none,
 * it is held to what it gains.
 */
export function loadPace(planFile: string, events: readonly LogEvent[]): PaceInput {
    const leg = legOf(events);
    if (leg === undefined) return {};
    const route = routeNameOf(events);
    const own = startXpOf(planFile, events);
    const before = triesBefore(planFile, events, leg, own);
    // asked only for work without a figure: the logs of a leg that has one are not all read
    const again = legRuns(PACE_REFERENCE, leg, route).length > 0 ? [] : unmeasuredSaid(planFile);
    return {
        leg,
        ...(route !== undefined && { route }),
        ...(own ? { startXp: own } : { guessed: true as const }),
        ...before,
        ...(again.length > 0 && { said: new Set([...(before.said ?? []), ...again]) }),
    };
}
