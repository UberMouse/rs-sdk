// Builds lib/leg-pace.json from finished route runs: how fast each leg and each kind of Slayer task went. For
// tools/leg-pace.ts.
import { goalSkills } from '../../lib/run-signals';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { besidePlan, legOf, paceEvents, routeNameOf, startXpOf } from '../../lib/leg-pace-logs';
import {
    BETWEEN_TASKS_TICKS,
    type KindPace,
    type LegPace,
    type Mark,
    marksOf,
    type PaceReference,
    routeOf,
    ticksOn,
} from '../../lib/leg-pace';
import { addParts, type LegParts, partsOf } from '../../lib/leg-report';
import { tryOf } from '../../lib/leg-report-logs';
import { type LogEvent, parseGained, PLAN_LOG, readEvents } from '../../lib/run-logs';

/** A leg shorter than this is held to its ticks as a whole. */
const CURVE_MIN_TICKS = 1500;
/** So is one with a stretch this long, of all it took, without the XP that would measure it: a quest, XP or not. */
const CURVE_MAX_GAP = 0.25;
const CURVE_POINTS = 24;

/** A leg a run got done, all its tries in one. */
export interface PlayedLeg {
    leg: string;
    run: string;
    /** The route's name in the log; absent for the maxing route. */
    route?: string;
    marks: Mark[];
    goals: string[];
    slayer: boolean;
    parts: LegParts;
}
/** A Slayer task that was finished. */
export interface PlayedTask {
    kind: string;
    kills: number;
    ticks: number;
    /** Its Slayer XP. */
    xp: number;
}

/** Every mark a plan log and its phase logs hold, not only those of its phase ends. */
function allMarks(file: string, events: LogEvent[], from: Mark): Mark[] {
    const whole: LogEvent[] = [];
    for (const e of events) {
        whole.push(e);
        if (e.type !== 'phase-start') continue;
        const log = besidePlan(file, e.logFile);
        for (const p of existsSync(log) ? readEvents(log) : []) if (p.type === 'progress') whole.push(p);
    }
    const out: Mark[] = [from];
    let xp = from.xp;
    let clock = from.tick;
    let last: number | null = null;
    for (const e of whole) {
        if (typeof e.tick !== 'number' || !/^(phase-start|phase-end|progress)$/.test(e.type)) continue;
        clock += ticksOn(last, e.tick);
        last = e.tick;
        const gained =
            e.type === 'phase-end'
                ? ((e.xpGained ?? {}) as Record<string, number>)
                : e.type === 'progress'
                  ? parseGained(e.gained)
                  : {};
        const now = { ...xp };
        for (const [k, v] of Object.entries(gained)) now[k] = (now[k] ?? 0) + v;
        out.push({ tick: clock, xp: now, away: 0, edge: true });
        if (e.type === 'phase-end') xp = now;
    }
    return out;
}

const MAXING = routeOf(undefined);
const NONE: LegParts = { road: 0, still: 0, failed: 0, work: 0 };

/** The legs a run's folder shows done, and its finished Slayer tasks. */
export function playedIn(dir: string): PlayedRun {
    const run = basename(dir).replace(/-live$/, '');
    const open = new Map<string, { marks: Mark[]; parts: LegParts }>();
    const legs: PlayedLeg[] = [];
    const tasks: PlayedTask[] = [];
    for (const f of readdirSync(dir)
        .filter(x => PLAN_LOG.test(x))
        .sort()) {
        const file = join(dir, f);
        const text = readFileSync(file, 'utf8');
        const events = paceEvents(text);
        const leg = legOf(events);
        const route = routeOf(routeNameOf(events));
        const xp = startXpOf(file, events);
        if (leg === undefined || !xp) continue;
        const { marks: before, parts: so } = open.get(`${route}/${leg}`) ?? { marks: [], parts: NONE };
        const parts = addParts(so, partsOf(tryOf(file, events)));
        const marks = [
            ...before,
            ...allMarks(file, events, { tick: before.at(-1)?.tick ?? 0, xp, away: 0, edge: true }),
        ];
        const seen = marksOf(events, []);
        seen.tasks.forEach((t, i) => {
            const next = seen.tasks[i + 1];
            if (t.kind === null || next?.kind !== null) return;
            const [from, to] = [seen.marks[t.from]!, seen.marks[next.from]!];
            const gained = (to.xp.Slayer ?? 0) - (from.xp.Slayer ?? 0);
            if (gained <= 0) return;
            tasks.push({ kind: t.kind, kills: t.kills, ticks: to.tick - from.tick, xp: gained });
        });
        if (!events.some(e => e.type === 'result' && e.status === 'done')) {
            open.set(`${route}/${leg}`, { marks, parts });
            continue;
        }
        open.delete(`${route}/${leg}`);
        legs.push({
            leg,
            run,
            ...(route !== MAXING && { route }),
            marks,
            goals: [...goalSkills(readEvents(file))],
            slayer: seen.tasks.length > 0,
            parts,
        });
    }
    return { run, legs, tasks };
}

const gainOf = (marks: readonly Mark[], skill: string) => (marks.at(-1)!.xp[skill] ?? 0) - (marks[0]!.xp[skill] ?? 0);

/** The leg's curve in `skills`, or null where the XP comes too unevenly to measure it by. */
function curveOf(marks: readonly Mark[], skills: readonly string[]): Pick<LegPace, 'curve' | 'first' | 'lump'> | null {
    const xp = (m: Mark) => skills.reduce((n, k) => n + (m.xp[k] ?? 0), 0);
    const first = marks[0]!;
    const end = marks.at(-1)!.tick - first.tick;
    // the tick each amount was first seen at
    const rises: [number, number][] = [[xp(first), 0]];
    for (const m of marks) if (xp(m) > rises.at(-1)![0]) rises.push([xp(m), m.tick - first.tick]);
    if (rises.length < 5) return null;
    const gaps = rises.slice(1).map((r, i) => r[1] - rises[i]![1]);
    const lump = Math.max(...gaps, end - rises.at(-1)![1]);
    if (lump > CURVE_MAX_GAP * end) return null;
    const step = rises.at(-1)![1] / CURVE_POINTS;
    const out = [rises[0]!];
    for (const r of rises.slice(1)) if (r[1] - out.at(-1)![1] >= step) out.push(r);
    if (out.at(-1) !== rises.at(-1)) out.push(rises.at(-1)!);
    return { curve: out, first: rises[1]![1], lump };
}

/** How a leg went, as the watchdog holds the next run to it. */
export function paceOf(p: PlayedLeg): LegPace {
    const ticks = p.marks.at(-1)!.tick - p.marks[0]!.tick;
    const flat = { ticks, run: p.run, ...(p.route !== undefined && { route: p.route }), parts: p.parts };
    if (p.slayer || ticks < CURVE_MIN_TICKS) return flat;
    const names = Object.keys(p.marks.at(-1)!.xp);
    const goals = names.filter(k => p.goals.includes(k.toLowerCase()) && gainOf(p.marks, k) > 0);
    const most = names.reduce((a, k) => (gainOf(p.marks, k) > gainOf(p.marks, a) ? k : a), names[0]!);
    const skills = goals.length > 0 ? goals : [most];
    const curve = curveOf(p.marks, skills);
    return curve ? { ...flat, skills, ...curve } : flat;
}

const WAY = BETWEEN_TASKS_TICKS;
/** The slowest of the kind's tasks: with few of them the next may well be as slow. */
export function kindPace(tasks: readonly PlayedTask[], runs: string[]): KindPace {
    const perKill = Math.max(...tasks.map(t => Math.max(1, t.ticks - WAY) / t.kills));
    const [xp, kills] = [tasks.reduce((n, t) => n + t.xp, 0), tasks.reduce((n, t) => n + t.kills, 0)];
    return {
        xp: Math.round(xp / kills),
        ticks: Math.round(perKill * 10) / 10,
        overhead: WAY,
        tasks: tasks.length,
        runs,
    };
}

/** What a run's folder shows (`playedIn`), under its name. */
export type PlayedRun = { run: string; legs: PlayedLeg[]; tasks: PlayedTask[] };

const byName = <T>(entries: Iterable<[string, T]>): Record<string, T> =>
    Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b, 'en')));

/**
 * `ref` with these runs in it: each leg as every run played it, one measured by its XP before one held to its ticks alone. What
 * `ref` has of a run named again is replaced, all else stays: logs are thrown away, their figures are not. A kind's tasks of one
 * run cannot be told apart later, so a run already counted there is not counted again.
 */
export function withRuns(ref: PaceReference, runs: readonly PlayedRun[]): PaceReference {
    const legs = new Map(Object.entries(ref.legs).map(([k, v]) => [k, [...v]]));
    for (const r of runs)
        for (const [leg, played] of Map.groupBy(r.legs, l => l.leg)) {
            const all = [...(legs.get(leg) ?? []).filter(p => p.run !== r.run), ...played.map(paceOf)];
            const byRoute = [...Map.groupBy(all, p => routeOf(p.route)).values()].map(same => {
                const curves = same.filter(p => p.curve);
                return curves.length > 0 ? curves : same;
            });
            legs.set(leg, byRoute.flat());
        }
    const kinds = new Map(Object.entries(ref.kinds));
    for (const r of runs)
        for (const [kind, tasks] of Map.groupBy(r.tasks, t => t.kind)) {
            const [old, own] = [kinds.get(kind), kindPace(tasks, [r.run])];
            if (old?.runs.includes(r.run)) continue;
            kinds.set(
                kind,
                old
                    ? {
                          ...old,
                          ticks: Math.max(old.ticks, own.ticks),
                          tasks: old.tasks + own.tasks,
                          runs: [...old.runs, r.run],
                      }
                    : own,
            );
        }
    return { legs: byName(legs), kinds: byName(kinds) };
}

/** `ref` with the legs and kinds of `runs` that it has nothing for, and no others: for runs of an older plan. */
export function filledFrom(ref: PaceReference, runs: readonly PlayedRun[]): PaceReference {
    const more = withRuns({ legs: {}, kinds: {} }, runs);
    const legs = Object.entries({ ...more.legs, ...ref.legs }).map(([leg, known]): [string, readonly LegPace[]] => {
        const routes = new Set(known.map(p => routeOf(p.route)));
        return [leg, [...known, ...(more.legs[leg] ?? []).filter(p => !routes.has(routeOf(p.route)))]];
    });
    return {
        legs: byName(legs),
        kinds: byName(Object.entries({ ...more.kinds, ...ref.kinds })),
    };
}
