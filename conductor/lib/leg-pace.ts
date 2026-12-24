// The run watchdog's yardstick for a route: how fast this very work went before, trips included. Pure, like
// run-watchdog.ts, which calls `paceFindings` from `check`; tools/lib/leg-pace.ts reads the files.
//
//   lowrate     the piece of work running now has lost LOST_TICKS beyond PACE_SLACK times what its expectation gives for the
//               goal XP it made, walks, banking and waits counted. A piece is a Slayer task, or a route leg over all its tries.
//   unmeasured  a piece has run UNMEASURED_TICKS with nothing to compare it with: nobody would notice it being slow
//
// What a piece is held to, the first there is:
//   a Slayer task  the kind's row (slayer/yield.ts), or the plan's own average where the plan swaps such a task away; the
//                  recorded tasks of the kind (leg-pace.json); with neither, the plan's average, and it is `unmeasured`
//   a route leg    the middle one of the reference runs (leg-pace.json), so that one slow run excuses none: ticks by the XP of
//                  the skills it trains, or for a quest or an errand the leg's ticks as a whole
//   any plan       the measured rate of its `method`
//
// Ticks are the game's own and run on over a login; XP is the account's, so a leg that is started again goes on where it was.
import reference from './leg-pace.json';
import type { LegParts } from './leg-report';
import type { MethodRate } from './run-rate';
import type { Finding, LogEvent } from './run-watchdog';
import { TURAEL_KINDS } from './slayer/spots';
import { KIND_YIELD, REFERENCE_XP_PER_TICK, skipVerdict } from './slayer/yield';
import { BANK_TASKS, TRAVEL_TASKS } from './time-share';
import { TICK_MS } from './util';
import { xpForLevel } from './xp';

/** A piece may take this many times its expected ticks before any count as lost. */
export const PACE_SLACK = 1.3;
/** Ticks lost beyond that which make a finding: 4 game minutes. At a third of the pace that is some 1,100 ticks in,
 * at half of it 1,800. One slow stretch is said once. */
export const LOST_TICKS = 600;
/** A piece without an expectation is said once it has run this long: shorter errands cannot cost much. */
export const UNMEASURED_TICKS = 300;
/** What comes between two Slayer tasks: the way to the master and the talk (126 to 158 ticks in 108 of them, 2026-12-24). */
export const BETWEEN_TASKS_TICKS = 160;

/** How a leg went in its reference run. */
export interface LegPace {
    ticks: number;
    /** The run it is from. */
    run: string;
    /** The skills whose XP measures it; with `curve`. */
    skills?: string[];
    /** The account's XP in `skills` and the ticks since the leg's start when it was reached. */
    curve?: [xp: number, ticks: number][];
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
export const PACE_REFERENCE = reference as unknown as PaceReference;

/** A point of the run: ticks since the piece's first try began, and the account's XP by skill (or what was gained, where that is not known). */
export interface Mark {
    tick: number;
    xp: Record<string, number>;
    /** Of those ticks, the ones in travel and bank phase runs that have ended. */
    away: number;
    /** A phase run begins or ends here, or a task. */
    edge: boolean;
}

export interface PaceInput {
    /** The route leg the plan runs as; none for a plan by itself, which is held to its method alone. */
    leg?: string;
    /** The account's XP by skill at the plan's start. */
    startXp?: Record<string, number>;
    /** The marks of the leg's tries before this one that did not get it done. */
    before?: readonly Mark[];
    /** The Slayer task the last of them left open, begun at that mark. */
    open?: Task;
    /** The keys of what those tries were found to be: said once is enough. */
    said?: ReadonlySet<string>;
    reference?: PaceReference;
}

/** `Fishing +4500, Hitpoints +12` -> { Fishing: 4500, Hitpoints: 12 } */
export const parseGained = (text: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const part of String(text ?? '').split(', ')) {
        const m = /^(.+) \+(\d+)$/.exec(part);
        if (m) out[m[1]!] = Number(m[2]);
    }
    return out;
};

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
    const phases = (events.find(e => e.type === 'start')?.phases ?? []) as { phase: string; task: string }[];
    const roads = new Set(phases.filter(p => TRAVEL_TASKS.has(p.task) || BANK_TASKS.has(p.task)).map(p => p.phase));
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
            mark();
        } else if (e.type === 'phase-end') {
            at(e);
            running = false;
            xp = plus(xp, (e.xpGained ?? {}) as Record<string, number>);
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
            mark();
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
            marks.push({ tick: clock, xp: closed ? xp : plus(xp, parseGained(e.gained)), away, edge: false });
        }
    return { marks, tasks };
}

/** What a piece is held to: the ticks it should take from one amount of XP to another, and what the figure is. */
export interface Expectation {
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
}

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
}

/** The ticks lost over `marks`: time adds, XP takes off what it should have cost; a piece that is ahead starts again from there. */
export function lostOver(marks: readonly Mark[], e: Expectation): Lost {
    let prev = marks[0]!;
    const lump = -PACE_SLACK * e.lump;
    let lost = lump - PACE_SLACK * e.overhead;
    // the way there is paid for by time alone: what is made faster than expected is no credit for later
    let floor = lost;
    let since = prev;
    let stretch = prev.tick;
    for (const m of marks.slice(1)) {
        const dt = m.tick - prev.tick;
        floor = Math.min(lump, floor + dt);
        lost += dt - PACE_SLACK * e.ticks(xpOf(prev, e.skills), xpOf(m, e.skills));
        if (lost <= floor) {
            lost = floor;
            if (floor === lump) {
                since = m;
                if (m.edge) stretch = m.tick;
            }
        }
        prev = m;
    }
    return { lost, since, now: prev, stretch };
}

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
                : slayerAt(row.xp / row.ticks, row.overhead, `the kind's row in lib/slayer/yield.ts`),
        };
    }
    if (seen)
        return {
            measured: true,
            expect: slayerAt(seen.xp / seen.ticks, seen.overhead, `${seen.tasks} recorded tasks of the kind`),
        };
    return { measured: false, expect: slayerAt(average, 500, `the plan's average, the kind has no figure of its own`) };
}

/** The skills whose XP measures the plan run's leg, by its reference. */
export const legSkills = (pace: PaceInput | undefined): readonly string[] =>
    (pace?.leg !== undefined && (pace.reference ?? PACE_REFERENCE).legs[pace.leg]?.find(p => p.skills)?.skills) || [];

const legExpectation = (leg: string, p: LegPace): Expectation | null =>
    p.curve && p.skills
        ? {
              what: p.skills.join(' and '),
              skills: p.skills,
              ticks: (a, b) => curveTicks(p.curve!, b) - curveTicks(p.curve!, a),
              overhead: 0,
              lump: p.lump ?? 0,
              source: `${leg} in ${p.run}`,
          }
        : null;

const rate = (n: number) => (n >= 100 ? String(Math.round(n)) : n.toFixed(1));

/** Other players near the bot in at least half of the running phase's reports. */
function company(phaseEvents: readonly LogEvent[]): string {
    const reports = phaseEvents.filter(e => e.type === 'progress').slice(-10);
    const near = reports.filter(e => Array.isArray(e.players) && e.players.length > 0);
    if (near.length === 0 || near.length < reports.length / 2) return '';
    const names = new Set(near.flatMap(e => (e.players as { name?: unknown }[]).map(p => String(p?.name))));
    return `; near it: ${[...names].slice(0, 4).join(', ')}`;
}

function slow(plan: string, piece: string, l: Lost, e: Expectation, tail: string): Finding | null {
    if (l.lost < LOST_TICKS) return null;
    const ticks = l.now.tick - l.since.tick;
    const [from, to] = [xpOf(l.since, e.skills), xpOf(l.now, e.skills)];
    // the XP the expected pace makes in that time, found by halving: a curve is only known the other way
    let [low, high] = [0, 1];
    while (e.ticks(from, from + high) < ticks && high < 1e8) high *= 2;
    for (let i = 0; i < 40; i++) {
        const mid = (low + high) / 2;
        if (e.ticks(from, from + mid) < ticks) low = mid;
        else high = mid;
    }
    const [real, expected] = [(to - from) / ticks, low / ticks];
    const over = Math.round(ticks - e.ticks(from, to));
    const road = Math.round((100 * (l.now.away - l.since.away)) / ticks);
    return {
        signal: 'lowrate',
        plan,
        key: `lowrate:${piece}:${l.stretch}`,
        evidence: `${piece}: ${rate(real)} ${e.what} XP a tick over ${ticks} ticks, trips included, where ${rate(expected)} is expected (${e.source}): ${over} ticks lost so far${road >= 25 ? `; ${road}% of the time went on walking and banking` : ''}${tail}`,
        detail: { piece, ticks, xp: to - from, rate: real, expected, lost: over, source: e.source },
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
        const e = legExpectation(leg, p);
        return { run: p.run, ticks: e ? e.ticks(xpOf(from, e.skills), xpOf(to, e.skills)) : p.ticks };
    });
    return middle(each, x => -x.ticks);
}

/** The `lowrate` and `unmeasured` findings of the piece of work that runs now. */
export function paceFindings(a: {
    plan: string;
    events: readonly LogEvent[];
    phaseEvents: readonly LogEvent[];
    pace: PaceInput;
    methodRate?: MethodRate;
}): Finding[] {
    const { plan, pace } = a;
    const ref = pace.reference ?? PACE_REFERENCE;
    const begin = pace.before?.at(-1)?.tick ?? 0;
    const { marks, tasks } = marksOf(a.events, a.phaseEvents, {
        ...START,
        tick: begin,
        xp: pace.startXp ?? {},
        away: pace.before?.at(-1)?.away ?? 0,
    });
    const tail = company(a.phaseEvents);
    const task = tasks.at(-1);
    if (task) {
        // the gem of a new process names the task that the one before it was at
        const { open } = pace;
        const goesOn = open && tasks.length === 1 && open.kind === task.kind && task.kills <= open.kills;
        const mine = goesOn ? [...pace.before!.slice(open.from), ...marks] : marks.slice(task.from);
        const ticks = mine.at(-1)!.tick - mine[0]!.tick;
        if (task.kind === null) {
            const over = ticks - PACE_SLACK * BETWEEN_TASKS_TICKS;
            if (over < LOST_TICKS) return [];
            return [
                {
                    signal: 'lowrate',
                    plan,
                    key: `lowrate:between-tasks:${tasks.length}`,
                    evidence: `no Slayer task for ${ticks} ticks, where the way to the next one takes ${BETWEEN_TASKS_TICKS}`,
                    detail: { piece: 'between tasks', ticks },
                },
            ];
        }
        const kills = goesOn ? open.kills : task.kills;
        const prayerDone = (mine.at(-1)!.xp.Prayer ?? 0) >= xpForLevel(99);
        const { expect, measured } = taskExpectation(task.kind, kills, prayerDone, ref);
        const piece = `the task of ${kills} ${task.kind}`;
        const out: Finding[] = [];
        if (!measured && ticks >= UNMEASURED_TICKS)
            out.push(unmeasured(plan, piece, ticks, 'no figure says what the kind should give (lib/slayer/yield.ts)'));
        const late = slow(plan, piece, lostOver(mine, expect), expect, tail);
        return late ? [...out, late] : out;
    }
    const all = [...(pace.before ?? []), ...marks];
    const ticks = all.at(-1)!.tick;
    const known = pace.leg === undefined ? undefined : ref.legs[pace.leg];
    if (known) {
        const curves = known.flatMap(p => legExpectation(pace.leg!, p) ?? []);
        if (curves.length > 0) {
            const { expect, l } = middle(
                curves.map(c => ({ expect: c, l: lostOver(all, c) })),
                x => x.l.lost,
            );
            const late = slow(plan, pace.leg!, l, expect, tail);
            return late ? [late] : [];
        }
        const usual = middle([...known], p => -p.ticks);
        const over = ticks - PACE_SLACK * usual.ticks;
        if (over < LOST_TICKS) return [];
        return [
            {
                signal: 'lowrate',
                plan,
                key: `lowrate:${pace.leg}`,
                evidence: `${pace.leg} has taken ${ticks} ticks${pace.before?.length ? ' over all its tries' : ''}, where the whole leg took ${usual.ticks} in ${usual.run}`,
                detail: { piece: pace.leg, ticks, expectedTicks: usual.ticks, source: usual.run },
            },
        ];
    }
    const m = a.methodRate;
    if (m) {
        const expect: Expectation = {
            what: m.skill,
            skills: [m.skill],
            ticks: (x, y) => ((y - x) / m.xpPerHour) * (3_600_000 / TICK_MS),
            overhead: 0,
            lump: 0,
            source: `method ${m.method}, measured ${m.xpPerHour}/h`,
        };
        const late = slow(plan, pace.leg ?? plan, lostOver(all, expect), expect, tail);
        return late ? [late] : [];
    }
    if (pace.leg === undefined || ticks < UNMEASURED_TICKS) return [];
    return [
        unmeasured(plan, prepName(pace.leg), ticks, 'no reference run played it and its plan names no measured method'),
    ];
}

export interface Unmeasured {
    legs: string[];
    kinds: string[];
}

/** Of these legs and Slayer kinds, those no figure is held against. */
export const withoutExpectation = (
    legs: readonly { name: string; measuredMethod: boolean }[],
    kinds: readonly string[],
    ref: PaceReference = PACE_REFERENCE,
): Unmeasured => ({
    legs: legs.filter(l => !ref.legs[l.name] && !l.measuredMethod).map(l => l.name),
    kinds: kinds.filter(k => !KIND_YIELD[k] && !ref.kinds[k]),
});
