// Builds lib/leg-pace.json from finished route runs: how fast each leg and each kind of Slayer task went. For
// tools/leg-pace.ts.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { besidePlan, legOf, paceEvents, startXpOf } from '../../lib/leg-pace-logs';
import {
    BETWEEN_TASKS_TICKS,
    type KindPace,
    type LegPace,
    type Mark,
    marksOf,
    type PaceReference,
    parseGained,
    ticksOn,
} from '../../lib/leg-pace';
import { readEvents } from '../../lib/live-watchdog';
import { PLAN_LOG } from '../../lib/run-logs';
import { goalSkills, type LogEvent } from '../../lib/run-watchdog';

/** A leg shorter than this is held to its ticks as a whole. */
const CURVE_MIN_TICKS = 1500;
/** So is one with a stretch this long, of all it took, without the XP that would measure it: a quest, XP or not. */
const CURVE_MAX_GAP = 0.25;
const CURVE_POINTS = 24;

/** A leg a run got done, all its tries in one. */
export interface PlayedLeg {
    leg: string;
    run: string;
    marks: Mark[];
    goals: string[];
    slayer: boolean;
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

/** The legs a run's folder shows done, and its finished Slayer tasks. */
export function playedIn(dir: string): { legs: PlayedLeg[]; tasks: PlayedTask[] } {
    const run = basename(dir).replace(/-live$/, '');
    const open = new Map<string, Mark[]>();
    const legs: PlayedLeg[] = [];
    const tasks: PlayedTask[] = [];
    for (const f of readdirSync(dir)
        .filter(x => PLAN_LOG.test(x))
        .sort()) {
        const file = join(dir, f);
        const text = readFileSync(file, 'utf8');
        const events = paceEvents(text);
        const leg = legOf(events);
        const xp = startXpOf(file, events);
        if (leg === undefined || !xp) continue;
        const before = open.get(leg) ?? [];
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
            open.set(leg, marks);
            continue;
        }
        open.delete(leg);
        legs.push({
            leg,
            run,
            marks,
            goals: [...goalSkills(readEvents(file))],
            slayer: seen.tasks.length > 0,
        });
    }
    return { legs, tasks };
}

const gainOf = (marks: readonly Mark[], skill: string) => (marks.at(-1)!.xp[skill] ?? 0) - (marks[0]!.xp[skill] ?? 0);

/** The leg's curve in `skills`, or null where the XP comes too unevenly to measure it by. */
function curveOf(marks: readonly Mark[], skills: readonly string[]): Pick<LegPace, 'curve' | 'lump'> | null {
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
    return { curve: out, lump };
}

/** How a leg went, as the watchdog holds the next run to it. */
export function paceOf(p: PlayedLeg): LegPace {
    const ticks = p.marks.at(-1)!.tick - p.marks[0]!.tick;
    const flat = { ticks, run: p.run };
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
export function kindPace(tasks: readonly PlayedTask[]): KindPace {
    const perKill = Math.max(...tasks.map(t => Math.max(1, t.ticks - WAY) / t.kills));
    const [xp, kills] = [tasks.reduce((n, t) => n + t.xp, 0), tasks.reduce((n, t) => n + t.kills, 0)];
    return { xp: Math.round(xp / kills), ticks: Math.round(perKill * 10) / 10, overhead: WAY, tasks: tasks.length };
}

/** The reference of these runs: each leg as every run played it, one measured by its XP before one held to its ticks alone. */
export function buildReference(runs: readonly { legs: PlayedLeg[]; tasks: PlayedTask[] }[]): PaceReference {
    const byLeg = Map.groupBy(
        runs.flatMap(r => r.legs),
        l => l.leg,
    );
    const legs: Record<string, LegPace[]> = {};
    for (const [leg, played] of [...byLeg].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
        const paces = played.map(paceOf);
        const curves = paces.filter(p => p.curve);
        legs[leg] = curves.length > 0 ? curves : paces;
    }
    const kinds = Map.groupBy(
        runs.flatMap(r => r.tasks),
        t => t.kind,
    );
    return {
        legs,
        kinds: Object.fromEntries(
            [...kinds].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([k, t]) => [k, kindPace(t)]),
        ),
    };
}
