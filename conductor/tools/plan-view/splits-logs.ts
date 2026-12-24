// The split timer's side of the disk: reads what a bot's runs directory says of its route run (the plan logs, the
// supervisor's logs, the saves taken before each leg) into what splits.ts folds. Read-only.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { constants, gunzipSync } from 'node:zlib';
import { REPO_ROOT } from '../../lib/env';
import { parseGained, parseNdjson, pidAlive, PLAN_LOG } from '../../lib/run-logs';
import { levelForXp } from '../../lib/xp';
import { decodeSave, saveProgress } from '../lib/save-file';
import { type LogEvent, stampTime } from './model';
import referenceRuns from './reference-runs.json';
import { type LegRunEnd, pace, type PaceInput, type PaceView, type ReferenceRun } from './split-pace';
import { workOf } from './split-sections';
import { countRun, type Mark, type Xp } from './splits';
import { outputOf } from '../lib/output';

/** A route that wrote nothing for this long is taken as gone, whatever its pid says: a phase logs every 30 s. */
const SILENT_MS = 5 * 60_000;
/** What the route adds to the reason of a leg it leaves in a dead end (conductor/lib/route-run.ts, `passes`). */
const GOES_ON = 'the leg goes on after it';

/** Skills at 99 as last recorded, of how many; null when nothing says. */
type Maxed = { at99: number; of: number } | null;

/** What a run's files say. */
export interface RunRead extends PaceInput {
    maxed: Maxed;
}

/** What the page draws, and ticks on from by itself. */
export interface SplitsReply {
    view: PaceView;
    complete: boolean;
    maxed: Maxed;
    clock: { leg: string | null; ticking: boolean; msPerTick: number | null; loginsUnchecked: number };
}

/** The panel's answer for a run; null without a reference to hold it against. */
export function splitsReply(read: RunRead): SplitsReply | null {
    const view = pace(read);
    const { current: leg, ticking, msPerTick, loginsUnchecked } = read.count;
    return (
        view && {
            view,
            complete: read.complete,
            maxed: read.maxed,
            clock: { leg, ticking, msPerTick, loginsUnchecked },
        }
    );
}

/** The client's count, and what a phase had gained by then, or that it ended done. */
interface Count {
    t: number;
    tick: number;
    /** What the phase had gained by then. */
    gained?: Xp;
    /** The phase ended with this. */
    final?: true;
    done?: string;
}

/** The routes the panel is about; another one (`skill-slayer`, `magic-66`) is no path to max. */
const MAX_ROUTE = 'ironman';
const MAX_ROUTES = new Set([MAX_ROUTE, 'ironman-opening']);

/** What one plan's log says, kept while the file stays as it is. */
interface PlanFile {
    /** The leg's name, or `<leg>/<prep>`; null for a plan of no leg. */
    leg: string | null;
    route: string | null;
    ticks: Count[];
    /** Played on a fast clock, which stamps events in game time. A log killed early may not say so. */
    fast: boolean;
    end: { status: string; reason: string } | null;
    /** The phases' runs, in order. */
    phases: string[];
    /** The phase still open at the log's end, whose own log goes on counting. */
    openPhase: string | null;
}

interface PlanEvent extends LogEvent {
    tick?: number;
    runId?: string;
    clock?: unknown;
    status?: string;
    reason?: string;
    route?: { name?: string; leg?: string };
    phase?: string;
    xpGained?: Record<string, number>;
}

/** Lines worth parsing: a Slayer plan's log holds megabytes of selections. */
const WANTED = /"type":"(source|phase-start|phase-end|tick-rate|result)"/;
const wantedLines = (text: string) =>
    text
        .split('\n')
        .filter(l => WANTED.test(l.slice(0, 80)))
        .join('\n');

function readPlan(text: string): PlanFile {
    const plan: PlanFile = {
        leg: null,
        route: null,
        ticks: [],
        fast: text.includes('"clock":{'),
        end: null,
        phases: [],
        openPhase: null,
    };
    for (const e of parseNdjson<PlanEvent>(wantedLines(text), x => typeof x.type === 'string')) {
        if (e.type === 'source') [plan.leg, plan.route] = [e.route?.leg ?? null, e.route?.name ?? null];
        else if (e.type === 'phase-start') {
            plan.openPhase = e.runId ?? null;
            if (e.runId) plan.phases.push(e.runId);
        } else if (e.type === 'phase-end') plan.openPhase = null;
        else if (e.type === 'result') plan.end = { status: e.status ?? '', reason: e.reason ?? '' };
        if (typeof e.tick !== 'number') continue;
        const at: Count = { t: e.t, tick: e.tick };
        if (e.type === 'phase-end' && e.xpGained) Object.assign(at, { gained: e.xpGained, final: true });
        if (e.type === 'phase-end' && e.status === 'done') at.done = e.phase;
        plan.ticks.push(at);
    }
    return plan;
}

/** The count a log line holds, and what its phase had gained by then. */
function countIn(l: string): Count | null {
    const t = /"t":(\d+)/.exec(l);
    const tick = /"tick":(\d+)/.exec(l);
    const gained = /"gained":"([^"]*)"/.exec(l);
    if (!t || !tick) return null;
    return { t: Number(t[1]), tick: Number(tick[1]), ...(gained && { gained: parseGained(gained[1]) }) };
}

/** The counts in a phase's log with what it had gained by them: only the last, or all of them. */
function phaseCounts(text: string, all: boolean): Count[] {
    const line = (at: number) => text.slice(text.lastIndexOf('\n', at) + 1).split('\n', 1)[0]!;
    const progress = '"type":"progress"';
    const lines = all
        ? text.split('\n').filter(l => l.includes(progress))
        : [line(text.lastIndexOf(progress)), line(text.lastIndexOf('"tick":'))];
    return [...new Set(lines)].flatMap(l => countIn(l) ?? []);
}

/** supervise.log: when a client logged in, and when the bot was out of the world. */
export function supervisorMarks(text: string): Mark[] {
    const kinds: [RegExp, 'in' | 'out' | 'gone' | 'stopped'][] = [
        [/^starting a client: /, 'gone'],
        [/^client connected$/, 'in'],
        [/^the bot is out of the world$/, 'out'],
        [/^stopped$/, 'stopped'],
    ];
    return text.split('\n').flatMap((line): Mark[] => {
        const m = /^(\S+Z) (.*)$/.exec(line);
        const kind = m && kinds.find(([re]) => re.test(m[2]!))?.[1];
        return kind ? [{ at: Date.parse(m[1]!), kind }] : [];
    });
}

/**
 * The runs supervise-route.log says were left in a dead end, which their own logs call failed. Its RESULT lines also name
 * legs "until met", but that is no word that a goal was reached: a leg's `until` also holds where it is not worth
 * going back for.
 */
export function passedRuns(text: string): Set<string> {
    const passed = new Set<string>();
    for (const x of parseNdjson<{ runId: string; reason: string }>(
        text
            .split('\n')
            .filter(l => l.startsWith('LEG '))
            .map(l => l.slice('LEG '.length))
            .join('\n'),
        e => typeof e.runId === 'string' && typeof e.reason === 'string',
    ))
        if (x.reason.endsWith(GOES_ON)) passed.add(x.runId);
    return passed;
}

/** A save's playtime as a mark: exact where the route took it before a leg, `loose` where someone took it by hand. */
function saveMark(file: string, ticks: number): Mark {
    return { at: stampTime(file) ?? 0, kind: 'save', ticks, loose: !/Z-before-[a-z0-9-]+\.sav$/.test(file) };
}

const readJson = (file: string): Record<string, unknown> | null => {
    try {
        return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    } catch {
        return null;
    }
};

const isAlive = (pid: unknown) => Number.isInteger(pid) && (pid as number) > 0 && pidAlive(pid as number);

export class SplitsLogs {
    private cache = new Map<string, { key: string; value: unknown }>();
    private routes = new Map<string, { key: string; legs: Promise<string[]> }>();
    /** The skills a recording starts with, which never change. */
    private starts = new Map<string, Xp>();

    constructor(private listLegs: (root: string) => Promise<string[]> = routeLegs) {}

    /** `read` of a file, done again only once the file has changed; null for a file that is gone. */
    private cached<T>(file: string, what: string, read: (bytes: Buffer) => T): T | null {
        try {
            const st = statSync(file);
            const key = `${st.mtimeMs}:${st.size}`;
            const slot = `${what} ${file}`;
            const hit = this.cache.get(slot);
            if (hit?.key === key) return hit.value as T;
            const value = read(readFileSync(file));
            this.cache.set(slot, { key, value });
            return value;
        } catch {
            return null;
        }
    }
    private text<T>(file: string, what: string, read: (text: string) => T): T | null {
        return this.cached(file, what, b => read(b.toString('utf8')));
    }

    /**
     * The run in `dir` as split-pace.ts takes it; null when no plan there is of the ironman route or none counted ticks. `fine` reads
     * every phase's progress lines too, for a reference's curves; without, XP is known at each phase's end and now.
     */
    async read(
        bot: string,
        dir: string,
        now = Date.now(),
        references = referenceRuns as unknown as ReferenceRun[],
        fine = false,
    ): Promise<RunRead | null> {
        const files = readdirSync(dir);
        const planIds = files.flatMap(f => PLAN_LOG.exec(f)?.[1] ?? []).sort();

        const plans = planIds.flatMap(runId => {
            const plan = this.text(join(dir, `${runId}.ndjson`), 'plan', readPlan);
            return plan?.ticks.length ? [{ runId, plan }] : [];
        });
        if (!plans.some(p => p.plan.route !== null && MAX_ROUTES.has(p.plan.route))) return null;
        const route = await this.routeOf(dir);
        const legs = new Set(route);
        const passedIds = this.text(join(dir, 'supervise-route.log'), 'route', passedRuns);
        const realTime = !plans.some(p => p.plan.fast);
        const marks: Mark[] = [];
        const runs: LegRunEnd[] = [];
        let lastAt = 0;
        let xp: Xp = {};
        for (const { runId, plan } of plans) {
            const stamp = stampTime(runId) ?? 0;
            // a plan started by hand names no route: its leg is the one it is called after
            const named = plan.leg ?? runId.slice(runId.indexOf('-plan-') + '-plan-'.length);
            const [leg, prep] = named.split('/') as [string, string?];
            if (plan.leg || legs.has(leg)) {
                marks.push({ at: stamp, kind: 'play', leg: workOf(leg, prep) });
                const cutOff = !plan.end || plan.end.reason.startsWith('killed by ');
                const status = cutOff ? 'open' : plan.end!.status === 'done' ? 'done' : 'failed';
                const passed = passedIds?.has(runId);
                runs.push({ leg, prep: prep !== undefined, status: passed ? 'passed' : status });
            }
            // a plan's first recording says what XP the account has; in between, what each phase gained is added up
            xp = this.startSkills(dir, plan.phases[0]) ?? xp;
            marks.push({ at: stamp, kind: 'note', xp });
            const counts = this.countsOf(dir, plan, fine);
            const add = (gained: Xp): Xp => ({
                ...xp,
                ...Object.fromEntries(Object.entries(gained).map(([k, n]) => [k, (xp[k] ?? 0) + n])),
            });
            // a fast clock's times are the game's, ahead of the real ones: its ticks go by the log's own stamp
            for (const c of counts) {
                const at = realTime ? c.t : stamp;
                marks.push({ at, kind: 'tick', tick: c.tick });
                if (!c.gained && !c.done) continue;
                const so = c.gained ? add(c.gained) : undefined;
                marks.push({ at, kind: 'note', ...(so && { xp: so }), ...(c.done && { phase: c.done }) });
                if (so && c.final) xp = so;
            }
            const killed = plan.openPhase && counts.findLast(c => c.gained);
            if (killed && !killed.final) xp = add(killed.gained!);
            lastAt = marks.at(-1)!.at;
        }
        if (!runs.length) return null;

        const saves = join(dir, 'saves');
        for (const f of existsSync(saves) ? readdirSync(saves).filter(x => x.endsWith('.sav')) : []) {
            const ticks = this.cached(join(saves, f), 'save', b => saveProgress(b).playtime);
            if (ticks !== null) marks.push(saveMark(f, ticks));
        }
        marks.push(...(this.text(join(dir, 'supervise.log'), 'supervisor', supervisorMarks) ?? []));
        marks.sort((a, b) => a.at - b.at);

        const status = readJson(join(dir, 'route-status.json'));
        const supervisor = Number(this.text(join(dir, 'supervise.pid'), 'pid', t => t.trim()) ?? NaN);
        const complete = status?.routeEnded === 'complete' && status.route === MAX_ROUTE;
        const alive =
            !complete &&
            (!realTime || now - lastAt < SILENT_MS) &&
            (isAlive(supervisor) || (!status?.routeEnded && isAlive(status?.pid)));

        return {
            bot,
            route,
            references,
            count: countRun(marks, { now, alive, realTime }),
            runs,
            complete,
            maxed: this.maxed(dir, files, saves),
        };
    }

    /** A plan's counts, with those its phases' own logs add, in order. */
    private countsOf(dir: string, plan: PlanFile, fine: boolean): Count[] {
        const inPhase = (runId: string, all: boolean) =>
            this.text(join(dir, `${runId}.ndjson`), all ? 'fine' : 'phase', t => phaseCounts(t, all)) ?? [];
        if (!fine) return plan.openPhase ? [...plan.ticks, ...inPhase(plan.openPhase, false)] : plan.ticks;
        // a phase's last line comes before its end, whose time may be the same
        return [...plan.phases.flatMap(id => inPhase(id, true)), ...plan.ticks].sort((a, b) => a.t - b.t);
    }

    private startSkills(dir: string, phase: string | undefined): Xp | null {
        if (!phase) return null;
        const file = join(dir, `${phase}.ticks.ndjson.gz`);
        const known = this.starts.get(file);
        if (known) return known;
        const skills = this.cached(file, 'skills', firstSkills);
        if (skills) this.starts.set(file, skills);
        return skills;
    }

    /** The route's legs in the checkout `dir` is in, else in this one. */
    private routeOf(dir: string): Promise<string[]> {
        // a copy of a run kept elsewhere is of no checkout
        const own = /\/conductor\/runs\/[^/]+$/.test(dir) ? join(dir, '../../..') : REPO_ROOT;
        const root = existsSync(join(own, 'conductor/routes/ironman.ts')) ? own : REPO_ROOT;
        const routes = join(root, 'conductor/routes');
        const key = String(Math.max(...readdirSync(routes).map(f => statSync(join(routes, f)).mtimeMs)));
        const hit = this.routes.get(root);
        if (hit?.key === key) return hit.legs;
        const legs = this.listLegs(root);
        this.routes.set(root, { key, legs });
        legs.catch(() => this.routes.delete(root));
        return legs;
    }

    /** Skills at 99: the newest recording's first full state and what its run has gained since, or a newer save. */
    private maxed(dir: string, files: string[], saves: string): Maxed {
        const save = existsSync(saves)
            ? readdirSync(saves)
                  .filter(f => f.endsWith('.sav'))
                  .sort()
                  .at(-1)
            : undefined;
        const recordings = files.filter(f => f.endsWith('.ticks.ndjson.gz')).sort();
        for (const f of recordings.toReversed().slice(0, 5)) {
            if (save && save > f) break;
            const start = this.cached(join(dir, f), 'skills', firstSkills);
            if (!start) continue;
            const log = join(dir, f.replace('.ticks.ndjson.gz', '.ndjson'));
            const gained = this.text(log, 'gained', gainedXp) ?? {};
            const levels = Object.entries(start).map(([skill, xp]) => levelForXp(xp + (gained[skill] ?? 0)));
            return { at99: levels.filter(l => l >= 99).length, of: levels.length };
        }
        if (!save) return null;
        const levels = this.cached(join(saves, save), 'levels', b => Object.values(decodeSave(b).levels));
        return levels && { at99: levels.filter(l => l >= 99).length, of: levels.length };
    }
}

/** Enough of a recording to hold its first state, which names every skill. */
const HEAD_BYTES = 200_000;
/** The client's name for the stat slot between Slayer and Runecraft that the game does not use. */
export const UNUSED_SKILL = /^Stat\d+$/;

/** Each skill's XP at a recording's start. */
function firstSkills(gz: Buffer): Record<string, number> | null {
    const head = gunzipSync(gz.subarray(0, HEAD_BYTES), { finishFlush: constants.Z_SYNC_FLUSH }).toString('utf8');
    const list = /"skills":(\[[^\]]*\])/.exec(head)?.[1];
    if (!list) return null;
    const skills = JSON.parse(list) as { name: string; experience: number }[];
    return Object.fromEntries(skills.filter(s => !UNUSED_SKILL.test(s.name)).map(s => [s.name, s.experience]));
}

/** What a task run's log last says it gained: its result's xpGained, else its latest progress ("Agility +573088"). */
export function gainedXp(text: string): Record<string, number> {
    const result = [...text.matchAll(/"xpGained":(\{[^}]*\})/g)].at(-1)?.[1];
    if (result) return JSON.parse(result) as Record<string, number>;
    const progress = [...text.matchAll(/"gained":"([^"]*)"/g)].at(-1)?.[1] ?? '';
    return Object.fromEntries(
        [...progress.matchAll(/([A-Z][a-z]+) \+([\d,]+)/g)].map(m => [m[1]!, Number(m[2]!.replaceAll(',', ''))]),
    );
}

/** The route's legs in order, listed by a process that ends again (route-legs.ts). */
export async function routeLegs(root: string): Promise<string[]> {
    const child = Bun.spawn(['bun', join(import.meta.dir, 'route-legs.ts'), root], { stdout: 'pipe', stderr: 'pipe' });
    const [out, err, code] = await Promise.all([outputOf(child.stdout), outputOf(child.stderr), child.exited]);
    if (code !== 0) throw new Error(`route-legs.ts ended with ${code}: ${err.slice(0, 500)}`);
    return JSON.parse(out) as string[];
}
