// The files behind lib/leg-pace.ts: what the account had when a plan run began, and the leg's tries before it. Read once per plan
// run, at its first check.
import { closeSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { constants, gunzipSync } from 'node:zlib';
import { recordingFile } from '../core/drivers/recording';
import { type Mark, marksOf, PACE_REFERENCE, type PaceInput, type Task } from './leg-pace';
import { PLAN_LOG } from './run-logs';
import { type LogEvent, parseNdjson } from './run-watchdog';

/** The first state is whole in this much of a recording (compressed): some 20 KB of text. */
const FIRST_STATE_BYTES = 32 * 1024;

/** The XP by skill in the first state of a phase's recording; undefined while there is none to read. */
export function firstXp(phaseLogFile: string): Record<string, number> | undefined {
    let fd: number | undefined;
    try {
        fd = openSync(recordingFile(phaseLogFile), 'r');
        const buf = Buffer.alloc(FIRST_STATE_BYTES);
        const n = readSync(fd, buf, 0, FIRST_STATE_BYTES, 0);
        const text = gunzipSync(buf.subarray(0, n), { finishFlush: constants.Z_SYNC_FLUSH }).toString('utf8');
        // the last line may be cut off
        for (const line of text.split('\n').slice(0, -1)) {
            const d = (JSON.parse(line) as { d?: { skills?: { name: string; experience: number }[] } }).d;
            // none are listed yet just after a login
            if (d?.skills?.some(k => k.experience > 0))
                return Object.fromEntries(d.skills.map(k => [k.name, k.experience]));
        }
    } catch {
        // no recording, or nothing whole in it yet
    } finally {
        if (fd !== undefined) closeSync(fd);
    }
    return undefined;
}

/** Lines worth parsing: a plan's log holds megabytes of selections. */
const WANTED = /"type":"(start|source|phase-start|phase-end|slayer|watchdog|result)"/;
export const paceEvents = (text: string): LogEvent[] =>
    parseNdjson(
        text
            .split('\n')
            .filter(l => WANTED.test(l.slice(0, 80)))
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

export const legOf = (events: readonly LogEvent[]): string | undefined => {
    const leg = (events.find(e => e.type === 'source')?.route as { leg?: unknown } | undefined)?.leg;
    return typeof leg === 'string' ? leg : undefined;
};

/** The XP at the start of a plan run, by its first phase run. */
export function startXpOf(planFile: string, events: readonly LogEvent[]): Record<string, number> | undefined {
    const first = events.find(e => e.type === 'phase-start');
    return first && firstXp(besidePlan(planFile, first.logFile));
}

const total = (xp: Record<string, number>) => Object.values(xp).reduce((a, b) => a + b, 0);

/** A run of a leg's plan. */
export interface LoggedTry {
    file: string;
    events: LogEvent[];
    /** The account's XP at its start; undefined where no phase run of it was recorded. */
    xp: Record<string, number> | undefined;
}

/**
 * The leg's tries since it was last done, before the one in `planFile`, which began with `startXp`. A try at more XP than the
 * account had then (where that is known) is of another life (a worker loaded with a save), and ends the count.
 */
export function triesOf(planFile: string, leg: string, startXp: Record<string, number> | undefined): LoggedTry[] {
    const dir = dirname(planFile);
    const name = basename(planFile).replace(/^.*?-plan-/, '-plan-');
    const tries: LoggedTry[] = [];
    let now = startXp ? total(startXp) : Infinity;
    for (const f of readdirSync(dir)
        .filter(x => PLAN_LOG.test(x) && x.endsWith(name) && x < basename(planFile))
        .sort()
        .toReversed()) {
        const file = join(dir, f);
        const events = read(file);
        if (legOf(events) !== leg) continue;
        if (events.some(e => e.type === 'result' && e.status === 'done')) break;
        const xp = startXpOf(file, events);
        if (xp && total(xp) > now) break;
        now = xp ? total(xp) : now;
        tries.unshift({ file, events, xp });
    }
    return tries;
}

/** The marks of the leg's tries, one after another, and what their watchdogs said. */
export function triesBefore(
    planFile: string,
    leg: string,
    startXp: Record<string, number>,
): Pick<PaceInput, 'before' | 'open' | 'said'> {
    // one without a recording was killed before its first phase run: no time to count
    const tries = triesOf(planFile, leg, startXp).flatMap(t => (t.xp ? [{ events: t.events, xp: t.xp }] : []));
    if (tries.length === 0) return {};
    let marks: Mark[] = [];
    let open: Task | undefined;
    for (const { events, xp } of tries) {
        const at = marks.length;
        const from = { tick: marks.at(-1)?.tick ?? 0, xp, away: marks.at(-1)?.away ?? 0, edge: true };
        const it = marksOf(events, [], from);
        marks = [...marks, ...it.marks];
        const last = it.tasks.at(-1);
        // one that goes on from the try before began there
        const same = it.tasks.length === 1 && open?.kind === last?.kind && (last?.kills ?? 0) <= (open?.kills ?? 0);
        if (last && !same) open = { ...last, from: at + last.from };
    }
    const said = tries.flatMap(t => t.events.filter(e => e.type === 'watchdog').map(e => String(e.key)));
    return { before: marks, ...(open?.kind && { open }), said: new Set(said) };
}

/** The `unmeasured` lines any run of this plan has said, whatever leg it stood before. */
function unmeasuredSaid(planFile: string): string[] {
    const name = basename(planFile).replace(/^.*?-plan-/, '-plan-');
    return readdirSync(dirname(planFile))
        .filter(f => PLAN_LOG.test(f) && f.endsWith(name) && f < basename(planFile))
        .flatMap(f => read(join(dirname(planFile), f)))
        .flatMap(e => (e.type === 'watchdog' && e.signal === 'unmeasured' ? [String(e.key)] : []));
}

/** What `check` needs to hold a plan run to its pace; undefined until its first phase run has recorded a state. */
export function loadPace(planFile: string, events: readonly LogEvent[]): PaceInput | undefined {
    const leg = legOf(events);
    if (leg === undefined) return {};
    const startXp = startXpOf(planFile, events);
    if (!startXp) return undefined;
    const before = triesBefore(planFile, leg, startXp);
    // asked only for work without a figure: the logs of a leg that has one are not all read
    const again = PACE_REFERENCE.legs[leg] ? [] : unmeasuredSaid(planFile);
    return { leg, startXp, ...before, ...(again.length > 0 && { said: new Set([...(before.said ?? []), ...again]) }) };
}
