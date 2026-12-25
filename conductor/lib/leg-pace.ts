// The run watchdog's yardstick for a route: how fast this very work went before, trips included. Pure, like
// run-watchdog.ts, which calls `paceFindings` from `check`; tools/lib/leg-pace.ts reads the files.
//
//   lowrate     the piece of work running now has lost LOST_TICKS beyond PACE_SLACK times what its expectation gives for the
//               goal XP it made, walks, banking and waits counted. A piece is a Slayer task, or a route leg over all its tries.
//               So has a route leg with none of its XP that has worked, walks and banking left out, NONE_TICKS longer than its
//               reference took to the first of it with them in.
//   unmeasured  a piece has run UNMEASURED_TICKS with nothing to compare it with: nobody would notice it being slow
//
// What a piece is held to, the first there is:
//   a Slayer task  the kind's row (slayer/yield.ts), or the plan's own average where the plan swaps such a task away; the
//                  recorded tasks of the kind (leg-pace.json); with neither, the plan's average, and it is `unmeasured`
//   a route leg    the middle one of the reference runs of the same route (leg-pace.json; `legRuns`), so that one slow run excuses none: ticks by the XP of
//                  the skills it trains, or for a quest or an errand the leg's ticks as a whole
//   any plan       the measured rate of its `method`, or of the stage after it that runs (method-rate.ts)
//
// Ticks are the game's own and run on over a login; XP is the account's, so a leg that is started again goes on where it was.
import { type LogEvent, parseGained, xpGainedOf } from './run-logs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LegParts } from './leg-report';
import type { MethodRate } from './run-rate';
import type { Finding } from './run-watchdog';
import { TURAEL_KINDS } from './slayer/spots';
import { KIND_YIELD, REFERENCE_XP_PER_TICK, skipVerdict, TURAEL_TASK } from './slayer/yield';
import { BANK_TASKS, TRAVEL_TASKS } from './time-share';
import { errMessage, TICK_MS } from './util';
import { xpForLevel } from './xp';

/** A piece may take this many times its expected ticks before any count as lost. */
export const PACE_SLACK = 1.3;
/** Ticks lost beyond that which make a finding: 4 game minutes. At a third of the pace that is some 1,100 ticks in,
 * at half of it 1,800. One slow stretch is said once. */
export const LOST_TICKS = 600;
/** A leg may work this much longer than its reference before its first XP: ordinary starts did by up to 180 (2026-12-24). */
export const NONE_TICKS = 200;
/** A piece without an expectation is said once it has run this long: shorter errands cannot cost much. */
export const UNMEASURED_TICKS = 300;
/** What comes between two Slayer tasks: the way to the master and the talk (126 to 158 ticks in 108 of them, 2026-12-24). */
export const BETWEEN_TASKS_TICKS = 160;

/** How a leg went in its reference run. */
export interface LegPace {
    ticks: number;
    /** The run it is from. */
    run: string;
    /** The route it played; absent for the maxing route. */
    route?: string;
    /** The skills whose XP measures it; with `curve`. */
    skills?: string[];
    /** The account's XP in `skills` and the ticks since the leg's start when it was reached. */
    curve?: [xp: number, ticks: number][];
    /** The ticks after which its first XP was seen; the curve has fewer points, so its second is later. Absent in older figures. */
    first?: number;
    /** The longest it went without any: potions are mixed and fish cooked by the pack. */
    lump?: number;
    /** Where its ticks went, for the report of a leg that has ended (leg-report.ts); absent where the run's logs are gone. */
    parts?: LegParts;
}

/** How a kind's Slayer tasks went in the reference runs: `ticks` a kill over the whole task, `overhead` once. */
export interface KindPace {
    xp: number;
    ticks: number;
    overhead: number;
    tasks: number;
    /** The runs they are from. */
    runs: string[];
}

export interface PaceReference {
    /** By leg, a prep as `<leg>/<prep>`: every reference run that got it done. A run is held to the middle one. */
    legs: Readonly<Record<string, readonly LegPace[]>>;
    kinds: Readonly<Record<string, KindPace>>;
}

/** The maxing route, which the figures without a `route` are of. */
const MAXING = 'ironman';
/** The route a leg's figure holds for: the maxing route also in parts (`ironman-8-slayer`), and where a log names none. */
export const routeOf = (name: string | undefined): string =>
    name === undefined || name === MAXING || name.startsWith(`${MAXING}-`) ? MAXING : name;
/** The reference runs of `leg` in the same route: another route's leg of that name is other work. */
export const legRuns = (ref: PaceReference, leg: string, route: string | undefined): readonly LegPace[] =>
    (ref.legs[leg] ?? []).filter(p => routeOf(p.route) === routeOf(route));

const isLegPace = (p: unknown): boolean =>
    typeof (p as LegPace | null)?.ticks === 'number' && typeof (p as LegPace).run === 'string';
const isKindPace = (p: unknown): boolean =>
    typeof (p as KindPace | null)?.ticks === 'number' && (p as KindPace).ticks > 0 && (p as KindPace).xp > 0;
/**
 * The figures of `file`; none, and one line that says so, where it can't be read: a run plays on without them. Read at a start and
 * not imported, as a file that does not parse would end the process at its import.
 */
export function readReference(file: string, say: (line: string) => void = console.error): PaceReference {
    try {
        const { legs, kinds } = JSON.parse(readFileSync(file, 'utf8')) as PaceReference;
        const good = {
            legs: Object.fromEntries(Object.entries(legs).filter(([, l]) => l.length > 0 && l.every(isLegPace))),
            kinds: Object.fromEntries(Object.entries(kinds).filter(([, k]) => isKindPace(k))),
        };
        const bad = [...Object.keys(legs), ...Object.keys(kinds)].filter(k => !good.legs[k] && !good.kinds[k]);
        if (bad.length > 0) say(`left out of ${file}, as their figures are not whole: ${bad.join(', ')}`);
        return good;
    } catch (e) {
        say(`the pace has no figures, ${file} can't be used: ${errMessage(e)}`);
        return { legs: {}, kinds: {} };
    }
}
const PACE_FILE = join(import.meta.dir, 'leg-pace.json');
export const PACE_REFERENCE = readReference(PACE_FILE);

/** A point of the run: ticks since the piece's first try began, and the account's XP by skill (or what was gained, where that is not known). */
export interface Mark {
    /** In a phase run that a Slayer task ended or began in: what the run had gained by then is not in `xp`. */
    inside?: true;
    tick: number;
    xp: Record<string, number>;
    /** Of those ticks, the ones in travel and bank phase runs that have ended. */
    away: number;
    /** A phase run begins or ends here, or a task. */
    edge: boolean;
    /** The phase that begins here. */
    phase?: string;
}

export interface PaceInput {
    /** The route leg the plan runs as; none for a plan by itself, which is held to its method alone. */
    leg?: string;
    /** The route it is a leg of, by its log. */
    route?: string;
    /** The account's XP by skill at the plan's start. */
    startXp?: Record<string, number>;
    /** The run's own start is not recorded (yet): it goes on from where the try before it ended. Load it again. */
    guessed?: true;
    /** The marks of the leg's tries before this one that did not get it done. */
    before?: readonly Mark[];
    /** The Slayer task the last of them left open, begun at that mark. */
    open?: Task;
    /** The keys of what those tries were found to be: said once is enough. */
    said?: ReadonlySet<string>;
    reference?: PaceReference;
}

const plus = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): Record<string, number> => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v;
    return out;
};

const START: Mark = { tick: 0, xp: {}, away: 0, edge: true };

/** A Slayer task of the run, or the time between two. */
export interface Task {
    /** The mark it began at. */
    from: number;
    kind: string | null;
    kills: number;
}

/** An event this little behind the one before it carries an older state; one further back is of a new login, which counts from 0. */
const LATE_TICKS = 50;
/** Ticks played from a count of `last` to one of `tick`. */
export const ticksOn = (last: number | null, tick: number): number =>
    last === null ? 0 : tick >= last ? tick - last : last - tick < LATE_TICKS ? 0 : tick;

/** The plan's phases that walk or bank. */
const roadPhases = (events: readonly LogEvent[]): ReadonlySet<string> => {
    const phases = (events.find(e => e.type === 'start')?.phases ?? []) as { phase: string; task: string }[];
    return new Set(phases.filter(p => TRAVEL_TASKS.has(p.task) || BANK_TASKS.has(p.task)).map(p => p.phase));
};

/**
 * The marks of a plan log, one at each start and end of a phase run and at each progress report of the running one, and the
 * Slayer tasks among them.
 */
export function marksOf(
    events: readonly LogEvent[],
    phaseEvents: readonly LogEvent[] = [],
    from: Mark = START,
): { marks: Mark[]; tasks: Task[] } {
    const marks: Mark[] = [from];
    const tasks: Task[] = [];
    let clock = from.tick;
    let last: number | null = null;
    let { xp, away } = from;
    const roads = roadPhases(events);
    let began = clock;
    const mark = (edge = true) => marks.push({ tick: clock, xp, away, edge });
    /** A task ended in the phase run that is open: its Slayer XP is that task's, not the next one's. */
    let closed = false;
    const at = (e: LogEvent) => {
        if (typeof e.tick !== 'number') return;
        clock += ticksOn(last, e.tick);
        last = Math.max(e.tick, last !== null && last - e.tick < LATE_TICKS ? last : 0);
    };
    let running = false;
    for (const e of events) {
        if (e.type === 'phase-start') {
            at(e);
            running = true;
            closed = false;
            began = clock;
            marks.push({ tick: clock, xp, away, edge: true, phase: String(e.phase) });
        } else if (e.type === 'phase-end') {
            at(e);
            running = false;
            xp = plus(xp, xpGainedOf(e));
            if (roads.has(String(e.phase))) away += clock - began;
            mark();
            // the finished task's last kill is in the XP of this phase run: the time between tasks begins behind it
            if (closed && tasks.length > 0) tasks.at(-1)!.from = marks.length - 1;
            closed = false;
        } else if (e.type === 'slayer') {
            at(e);
            const task = e.task as { key?: unknown; left?: unknown } | null | undefined;
            const kind = typeof task?.key === 'string' ? task.key : null;
            const kills = typeof task?.left === 'number' ? task.left : 0;
            const now = tasks.at(-1);
            // the gem repeats the task there is
            if (now && now.kind === kind && e.event === 'gem') continue;
            closed = running && kind === null;
            marks.push({ tick: clock, xp, away, edge: true, ...(running && { inside: true }) });
            tasks.push({ from: marks.length - 1, kind, kills });
        }
    }
    const until = events.findLast(e => /^(phase-start|slayer)$/.test(e.type))?.t ?? 0;
    if (running)
        for (const e of phaseEvents) {
            // a task that ended or began in this run is at a later count than the reports before it
            if (e.type !== 'progress' || typeof e.tick !== 'number' || e.t < until) continue;
            at(e);
            // a task that ended in this very run: what it gained is that one's
            marks.push(
                closed
                    ? { tick: clock, xp, away, edge: false, inside: true }
                    : { tick: clock, xp: plus(xp, parseGained(e.gained)), away, edge: false },
            );
        }
    return { marks, tasks };
}

/** What a piece is held to: the ticks it should take from one amount of XP to another, and what the figure is. */
interface Expectation {
    /** `Slayer`, `Fishing and Cooking`. */
    what: string;
    skills: readonly string[];
    ticks(fromXp: number, toXp: number): number;
    /** Ticks to spend before the first XP: the way there. */
    overhead: number;
    /** Ticks it goes without XP as a matter of course. */
    lump: number;
    /** Where the figure is from. */
    source: string;
    /** The XP a curve begins at. */
    begins?: number;
}

/** `e` for marks that begin at `start`: where the account's XP was not known there, they hold what was gained, and it is taken to have begun where the figure does. */
const fromStart = (e: Expectation, start: Mark): Expectation => {
    const at = e.begins ?? 0;
    if (at === 0 || e.skills.some(k => start.xp[k] !== undefined)) return e;
    return { ...e, ticks: (a, b) => e.ticks(at + a, at + b) };
};

const xpOf = (m: Mark, skills: readonly string[]) => skills.reduce((n, k) => n + (m.xp[k] ?? 0), 0);

/** The ticks at which the curve has `xp`, on past both its ends at its average pace. */
export function curveTicks(curve: readonly [number, number][], xp: number): number {
    const [first, last] = [curve[0]!, curve.at(-1)!];
    const pace = (last[1] - first[1]) / (last[0] - first[0]);
    if (xp <= first[0]) return first[1] - (first[0] - xp) * pace;
    if (xp >= last[0]) return last[1] + (xp - last[0]) * pace;
    const i = curve.findIndex(p => p[0] >= xp);
    const [a, b] = [curve[i - 1]!, curve[i]!];
    return a[1] + ((xp - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
}

export interface Lost {
    /** Ticks beyond PACE_SLACK times the expected ones, since the piece was last on pace. */
    lost: number;
    since: Mark;
    now: Mark;
    /** The last start or end of a phase run at which it was on pace: the same for one slow stretch however often it is looked at. */
    stretch: number;
    /** The most that was lost in this stretch. */
    peak: number;
}

/**
 * The ticks lost over `marks`: time adds, XP takes off what it should have cost; a piece that is ahead starts again from there. So does
 * one that lost `limit` and has won as much back since its worst: that takes a good while on pace (or less, ahead of it), and what is
 * lost after it is a new stretch, to be said by itself.
 */
export function lostOver(marks: readonly Mark[], e: Expectation, limit = LOST_TICKS): Lost {
    let prev = marks[0]!;
    const lump = -PACE_SLACK * e.lump;
    let lost = lump - PACE_SLACK * e.overhead;
    // the way there is paid for by time alone: what is made faster than expected is no credit for later
    let floor = lost;
    let since = prev;
    let stretch = prev.tick;
    let peak = 0;
    for (const m of marks.slice(1)) {
        const dt = m.tick - prev.tick;
        floor = Math.min(lump, floor + dt);
        lost += dt - PACE_SLACK * e.ticks(xpOf(prev, e.skills), xpOf(m, e.skills));
        peak = Math.max(peak, lost);
        // a pack that is turned into XP at once is no such while
        const over = peak >= limit && peak - lost >= limit - lump;
        if (over) {
            floor = lump;
            stretch = m.tick;
        }
        if (over || lost <= floor) {
            lost = floor;
            peak = 0;
            if (floor === lump) {
                since = m;
                if (m.edge) stretch = m.tick;
            }
        }
        prev = m;
    }
    return { lost, since, now: prev, stretch, peak };
}

/** What a loss adds to its finding's key: it is said at `limit`, and again at 4 and at 16 times that. */
const grown = (lost: number, limit = LOST_TICKS): string => {
    const times = [16, 4].find(n => lost >= n * limit);
    return times === undefined ? '' : `:x${times}`;
};

/** Whether tasks of the kind are Turael's own, which no plan can swap. */
const isTurael = (kind: string) => TURAEL_KINDS.includes(kind);

const slayerAt = (xpPerTick: number, overhead: number, source: string): Expectation => ({
    what: 'Slayer',
    skills: ['Slayer'],
    ticks: (a, b) => (b - a) / xpPerTick,
    overhead,
    lump: 0,
    source,
});

/** What a Slayer leg is held to over all its tasks. A fair run is behind by up to 1,900 ticks for a while (c6fresh1 and c6fresh2). */
const SLAYER_LOST_TICKS = 2500;
const SLAYER_PACE = slayerAt(REFERENCE_XP_PER_TICK.prayerDone, 500, "the plan's average over all kinds");

/** What a Slayer task is held to; `measured` false for the plan's average in the place of a figure of its own. */
export function taskExpectation(
    kind: string,
    kills: number,
    prayerDone: boolean,
    ref: PaceReference = PACE_REFERENCE,
): { expect: Expectation; measured: boolean } {
    const row = KIND_YIELD[kind];
    const seen = ref.kinds[kind];
    const average = REFERENCE_XP_PER_TICK[prayerDone ? 'prayerDone' : 'bones'];
    if (row) {
        const swapped = !isTurael(kind) && skipVerdict(kind, kills, { prayerDone })?.skip === true;
        return {
            measured: true,
            expect: swapped
                ? slayerAt(average, row.overhead, `the plan's average, as it swaps a task this slow`)
                : slayerAt(row.xp / row.ticks, row.overhead, 'planned for this monster, lib/slayer/yield.ts'),
        };
    }
    if (seen)
        return {
            measured: true,
            expect: slayerAt(seen.xp / seen.ticks, seen.overhead, `${seen.tasks} recorded tasks of the kind`),
        };
    // his tasks are worth less than the plan's, and no plan can swap them
    if (isTurael(kind))
        return {
            measured: false,
            expect: slayerAt(
                TURAEL_TASK.xp / TURAEL_TASK.ticks,
                500,
                "the average of Turael's tasks, the kind has no figure of its own",
            ),
        };
    return { measured: false, expect: slayerAt(average, 500, `the plan's average, the kind has no figure of its own`) };
}

/** The skills whose XP measures the plan run's leg, by its reference. */
export const legSkills = (pace: PaceInput | undefined): readonly string[] =>
    (pace?.leg !== undefined &&
        legRuns(pace.reference ?? PACE_REFERENCE, pace.leg, pace.route).find(p => p.skills)?.skills) ||
    [];

const legExpectation = (leg: string, p: LegPace): Expectation | null =>
    p.curve && p.skills
        ? {
              what: p.skills.join(' and '),
              skills: p.skills,
              ticks: (a, b) => curveTicks(p.curve!, b) - curveTicks(p.curve!, a),
              overhead: 0,
              lump: p.lump ?? 0,
              source: `${leg} in ${p.run}`,
              begins: p.curve[0]![0],
          }
        : null;

const rate = (n: number) => (n >= 100 ? String(Math.round(n)) : n.toFixed(1));

/** How many other players stood near the bot in at least half of the running phase's reports; never who. */
function company(phaseEvents: readonly LogEvent[]): string {
    const reports = phaseEvents.filter(e => e.type === 'progress').slice(-10);
    const near = reports.flatMap(e => (Array.isArray(e.players) && e.players.length > 0 ? [e.players.length] : []));
    if (near.length === 0 || near.length < reports.length / 2) return '';
    return `; other players near it: up to ${Math.max(...near)} at a time`;
}

/** How the piece of work that runs now goes: what the alarm fires on and the "right now" page shows (lib/now/pace.ts). */
export interface PaceVerdict {
    /** `the task of 80 bats`, or the leg. */
    piece: string;
    /** What its rate is in, `Slayer`; null where only its ticks can be held against something. */
    skill: string | null;
    /** XP a tick, or the ticks taken. Of a slow piece since it was last on pace, else since it began. */
    real: number;
    /** The same of the expectation; null where there is none. */
    expected: number | null;
    /** Where that is from. */
    source: string;
    ticks: number;
    xp: number;
    /** Ticks over the expected ones; 0 without an expectation. */
    over: number;
    /** The share of `ticks` that went on walking and banking. */
    road: number;
    /** It lost LOST_TICKS (a whole Slayer leg SLAYER_LOST_TICKS) beyond PACE_SLACK: an alarm. */
    slow: boolean;
    /** Beyond PACE_SLACK, but not by so much. */
    behind: boolean;
    /** The way there or the first pack can explain it still. */
    early: boolean;
    /** Nothing was measured for it: `expected` is an average, or null. */
    unmeasured: boolean;
    /** The leg has made none of its XP, and its reference had the first after `usual` ticks: an alarm of its own. */
    none?: { ticks: number; usual: number };
    /** The finding's key: the same for one slow stretch until its loss has grown to 4 times. */
    key: string;
}

function byXp(
    piece: string,
    marks: readonly Mark[],
    e: Expectation,
    { l, limit = LOST_TICKS, unmeasured = false }: { l: Lost; limit?: number; unmeasured?: boolean },
): PaceVerdict {
    const slow = l.lost >= limit;
    const since = slow ? l.since : marks[0]!;
    const ticks = l.now.tick - since.tick;
    const [from, to] = [xpOf(since, e.skills), xpOf(l.now, e.skills)];
    // the XP the expected pace makes in that time, found by halving: a curve is only known the other way
    let [low, high] = [0, 1];
    while (e.ticks(from, from + high) < ticks && high < 1e8) high *= 2;
    for (let i = 0; i < 40; i++) {
        const mid = (low + high) / 2;
        if (e.ticks(from, from + mid) < ticks) low = mid;
        else high = mid;
    }
    const per = Math.max(1, ticks);
    const early = !slow && ticks <= Math.max(UNMEASURED_TICKS, e.overhead + e.lump);
    return {
        piece,
        skill: e.what,
        real: (to - from) / per,
        expected: low / per,
        source: e.source,
        ticks,
        xp: to - from,
        over: Math.round(ticks - e.ticks(from, to)),
        road: (l.now.away - since.away) / per,
        slow,
        behind: !slow && !early && l.lost > 0,
        early,
        unmeasured,
        key: `lowrate:${piece}:${l.stretch}${grown(l.peak, limit)}`,
    };
}

/** A piece that is held to its ticks alone: `usual` for the whole of it, null for nothing. */
const byTicks = (piece: string, ticks: number, usual: number | null, source: string): PaceVerdict => ({
    piece,
    skill: null,
    real: ticks,
    expected: usual,
    source,
    ticks,
    xp: 0,
    over: usual === null ? 0 : ticks - usual,
    road: 0,
    slow: usual !== null && ticks - PACE_SLACK * usual >= LOST_TICKS,
    behind: usual !== null && ticks > usual && ticks - PACE_SLACK * usual < LOST_TICKS,
    early: false,
    unmeasured: usual === null,
    key: `lowrate:${piece}${usual === null ? '' : grown(ticks - PACE_SLACK * usual)}`,
});

function slowFinding(plan: string, v: PaceVerdict, tail: string): Finding {
    const { piece, ticks, over, source } = v;
    const road = Math.round(100 * v.road);
    return {
        signal: 'lowrate',
        plan,
        key: v.key,
        evidence: `${piece}: ${rate(v.real)} ${v.skill} XP a tick over ${ticks} ticks, trips included, where ${rate(v.expected!)} is expected (${source}): ${over} ticks lost so far${road >= 25 ? `; ${road}% of the time went on walking and banking` : ''}${tail}`,
        detail: { piece, ticks, xp: v.xp, rate: v.real, expected: v.expected!, lost: over, source },
    };
}

/** The same errand stands before many legs: what is said of it is said once. */
const prepName = (leg: string) => leg.slice(leg.indexOf('/') + 1);

const unmeasured = (plan: string, piece: string, ticks: number, why: string): Finding => ({
    signal: 'unmeasured',
    plan,
    key: `unmeasured:${piece}`,
    evidence: `${piece} has run ${ticks} ticks and ${why}: judge its pace yourself`,
    detail: { piece, ticks },
});

/** The middle one by `of`, the lower of two: one slow run among the references excuses nothing, and one fast run blames nobody. */
const middle = <T>(list: readonly T[], of: (x: T) => number): T =>
    list.toSorted((a, b) => of(a) - of(b))[Math.floor((list.length - 1) / 2)]!;

/** The ticks the leg should have taken for the XP made from `from` to `to`, by the middle one of `runs`. */
export function legFigure(leg: string, runs: readonly LegPace[], from: Mark, to: Mark): { ticks: number; run: string } {
    const each = runs.map(p => {
        const curve = legExpectation(leg, p);
        const e = curve && fromStart(curve, from);
        return { run: p.run, ticks: e ? e.ticks(xpOf(from, e.skills), xpOf(to, e.skills)) : p.ticks };
    });
    return middle(each, x => -x.ticks);
}

/** The stage of the method's plan that runs now, and its marks: another's time is not its own, and earned none of its XP. */
function stageNow(m: MethodRate, marks: readonly Mark[]) {
    const of = ({ phase }: Mark) => m.stages?.find(s => s.phases.includes(phase!));
    const now = marks.findLast(x => x.phase !== undefined);
    const stage = now && of(now);
    const other = marks.findLastIndex(x => x.phase !== undefined && of(x) !== stage);
    const from = other < 0 ? 0 : marks.findIndex((x, i) => i > other && x.phase !== undefined);
    return { skill: m.skill, xpPerHour: m.xpPerHour, ...stage, marks: marks.slice(from) };
}

interface PaceArgs {
    plan: string;
    events: readonly LogEvent[];
    /** The running phase's own log. */
    phaseEvents: readonly LogEvent[];
    pace: PaceInput;
    methodRate?: MethodRate;
}

/**
 * `none` for a leg that has earned nothing in NONE_TICKS more ticks of work than the middle one of its reference runs had it after, walks and all.
 * Its own walks do not count: a leg may start a long way off. A walk that goes wrong is another finding (`detour`, `resting`).
 */
function noneYet(a: PaceArgs, runs: readonly LegPace[], marks: readonly Mark[], skills: readonly string[]) {
    const firsts = runs.flatMap(({ first, curve }) => first ?? curve?.find(p => p[0] > curve[0]![0])?.[1] ?? []);
    const [begin, now] = [marks[0]!, marks.at(-1)!];
    if (firsts.length === 0 || xpOf(now, skills) !== xpOf(begin, skills)) return {};
    const last = a.events.findLast(e => e.type === 'phase-start' || e.type === 'phase-end');
    if (last?.type === 'phase-start' && roadPhases(a.events).has(String(last.phase))) return {};
    const usual = middle(firsts, t => -t);
    const ticks = now.tick - begin.tick;
    return ticks - (now.away - begin.away) >= usual + NONE_TICKS ? { none: { ticks, usual } } : {};
}

/** The verdict on the piece of work that runs now; null for a plan that is no leg and names no method. */
export function paceVerdict(a: PaceArgs): PaceVerdict | null {
    const { plan, pace } = a;
    const ref = pace.reference ?? PACE_REFERENCE;
    const begin = pace.before?.at(-1)?.tick ?? 0;
    const { marks, tasks } = marksOf(a.events, a.phaseEvents, {
        ...START,
        tick: begin,
        xp: pace.startXp ?? pace.before?.at(-1)?.xp ?? {},
        away: pace.before?.at(-1)?.away ?? 0,
    });
    const all = [...(pace.before ?? []), ...marks];
    /** All tasks and the ways between them as one, where that is slow: many can each lose less than an alarm takes. */
    const slowSlayer = (): PaceVerdict | null => {
        const whole = all.filter(m => !m.inside);
        const l = lostOver(whole, SLAYER_PACE, SLAYER_LOST_TICKS);
        if (l.lost < SLAYER_LOST_TICKS) return null;
        return byXp(`${pace.leg ?? plan}, all its tasks as one`, whole, SLAYER_PACE, { l, limit: SLAYER_LOST_TICKS });
    };
    const task = tasks.at(-1);
    if (task) {
        // the gem of a new process names the task that the one before it was at
        const { open } = pace;
        const goesOn = open && tasks.length === 1 && open.kind === task.kind && task.kills <= open.kills;
        const mine = goesOn ? [...pace.before!.slice(open.from), ...marks] : marks.slice(task.from);
        if (task.kind === null) {
            const ticks = mine.at(-1)!.tick - mine[0]!.tick;
            const way = byTicks('the way to the next Slayer task', ticks, BETWEEN_TASKS_TICKS, 'the usual way there');
            const key = `lowrate:between-tasks:${tasks.length}${grown(ticks - PACE_SLACK * BETWEEN_TASKS_TICKS)}`;
            return way.slow ? { ...way, key } : (slowSlayer() ?? { ...way, key });
        }
        const kills = goesOn ? open.kills : task.kills;
        const prayerDone = (mine.at(-1)!.xp.Prayer ?? 0) >= xpForLevel(99);
        const { expect, measured } = taskExpectation(task.kind, kills, prayerDone, ref);
        const own = byXp(`the task of ${kills} ${task.kind}`, mine, expect, {
            l: lostOver(mine, expect),
            unmeasured: !measured,
        });
        return own.slow ? own : (slowSlayer() ?? own);
    }
    const ticks = all.at(-1)!.tick;
    const known = pace.leg === undefined ? [] : legRuns(ref, pace.leg, pace.route);
    if (known.length > 0) {
        const curves = known.flatMap(p => legExpectation(pace.leg!, p) ?? []).map(e => fromStart(e, all[0]!));
        if (curves.length > 0) {
            const { expect, l } = middle(
                curves.map(c => ({ expect: c, l: lostOver(all, c) })),
                x => x.l.lost,
            );
            return { ...byXp(pace.leg!, all, expect, { l }), ...noneYet(a, known, all, expect.skills) };
        }
        const usual = middle([...known], p => -p.ticks);
        return byTicks(pace.leg!, ticks, usual.ticks, `the whole leg in ${usual.run}`);
    }
    const m = a.methodRate;
    if (m) {
        const { skill, xpPerHour, marks: own } = stageNow(m, all);
        const expect: Expectation = {
            what: skill,
            skills: [skill],
            ticks: (x, y) => ((y - x) / xpPerHour) * (3_600_000 / TICK_MS),
            overhead: 0,
            lump: 0,
            source: `method ${m.method}, measured ${xpPerHour}/h`,
        };
        return byXp(pace.leg ?? plan, own, expect, { l: lostOver(own, expect) });
    }
    return pace.leg === undefined ? null : byTicks(prepName(pace.leg), ticks, null, '');
}

/** The `lowrate` and `unmeasured` findings of the piece of work that runs now. */
export function paceFindings(a: PaceArgs): Finding[] {
    const { plan, pace } = a;
    const v = paceVerdict(a);
    if (v === null) return [];
    const out: Finding[] = [];
    if (v.unmeasured && v.ticks >= UNMEASURED_TICKS)
        out.push(
            unmeasured(
                plan,
                v.piece,
                v.ticks,
                v.skill === null
                    ? 'no reference run played it and its plan names no measured method'
                    : 'no figure says what the kind should give (lib/slayer/yield.ts)',
            ),
        );
    // a leg that is slow already says as much
    if (v.none && !v.slow)
        out.push({
            signal: 'lowrate',
            plan,
            key: `lowrate:${v.piece}:none`,
            evidence: `${v.piece} has earned no ${v.skill} XP in the ${v.none.ticks} ticks since it began, where the first came after ${v.none.usual} in its reference${company(a.phaseEvents)}`,
            detail: { piece: v.piece, ticks: v.none.ticks, xp: 0, usualTicks: v.none.usual },
        });
    if (v.slow && v.skill !== null) out.push(slowFinding(plan, v, company(a.phaseEvents)));
    else if (v.slow)
        out.push({
            signal: 'lowrate',
            plan,
            key: v.key,
            evidence: `${v.piece} has taken ${v.ticks} ticks${pace.before?.length ? ' over all its tries' : ''}, where ${v.source} took ${v.expected}`,
            detail: { piece: v.piece, ticks: v.ticks, expectedTicks: v.expected!, source: v.source },
        });
    return out;
}

export interface Unmeasured {
    legs: string[];
    kinds: string[];
}

/** Of these legs of the maxing route and Slayer kinds, those no figure is held against. */
export const withoutExpectation = (
    legs: readonly { name: string; measuredMethod: boolean }[],
    kinds: readonly string[],
    ref: PaceReference = PACE_REFERENCE,
): Unmeasured => ({
    legs: legs.filter(l => legRuns(ref, l.name, undefined).length === 0 && !l.measuredMethod).map(l => l.name),
    kinds: kinds.filter(k => !KIND_YIELD[k] && !ref.kinds[k]),
});
