// What a run is doing right now, in one shape for every kind of work: the "right now" panel of the plan viewer draws it
// (conductor/docs/plan-view.md). A describer is a pure function of the run's logs and the bot's recorded state (`NowInput`), so it
// works on a run of an older build that knows nothing of it, and a test can hand it a recorded run. `describeNow` picks one: by the
// plan (lib/now/slayer.ts) or by the task being played (lib/now/tasks.ts), over defaults every leg gets (lib/now/basics.ts).
//
// A fact that is not known is left out, never guessed.
import type { PaceInput } from '../leg-pace';
import type { PlanAbout } from './goals';

/** One line of a plan's or a task's log. */
export type NowEvent = Record<string, unknown> & { t: number; type: string };

/** How far the work is: "23 of 80 kills". */
export interface NowCount {
    /** What is counted, plural: "kills", "fish cooked". */
    unit: string;
    done: number;
    /** Null where there is no known end: only `done` is shown. */
    total: number | null;
    /** The share of it done, 0 to 1, where it is not done/total (a level counts by its XP). */
    share?: number;
    /** What is left in place of `total - done`: "about 1,200 fish to go". */
    leftText?: string;
}

/** A short labelled fact: "Food left", "9 fish". */
export interface NowFact {
    label: string;
    value: string;
    /** `bad` is shown as an alarm. */
    tone?: 'bad' | 'good';
}

/** How fast it goes against what was expected. */
export interface NowPace {
    /** What the two figures are: "Slayer XP a tick". */
    unit: string;
    real: number;
    /** Null where nothing says what to expect. */
    expected: number | null;
    /** Where the expected figure is from: "planned for this monster". */
    basis?: string;
    /** Too slow, by the rule of whoever works it out: shown as an alarm. */
    slow: boolean;
    /** The plan itself is poor: keeping to it still costs the run. What it is planned at and what the average is, in the same unit. */
    poor?: { planned: number; average: number };
    /** Under the plan, but not so far that it is an alarm. */
    behind: boolean;
    /** Too early to say how it goes. */
    early: boolean;
    /** Fewer is better (ticks taken), not more (XP a tick). */
    lessIsBetter?: true;
}

export interface Now {
    /** The work, big: "Aberrant Specters". */
    title: string;
    /** What the work is part of: "Slayer task from Chaeldar". */
    kind: string;
    /** What the bot does at this moment and why, one line. */
    doing: string;
    count: NowCount | null;
    pace: NowPace | null;
    facts: NowFact[];
    /** What happens next and when: "Goes for food at 14 left". */
    next: string | null;
    /** The wall clock at which `next` comes, where it is a wait with an end; the page counts down to it. */
    nextAt: number | null;
    /** What ends it all: "Ends at Slayer 99 (now 77)". */
    ends: string | null;
    /** What is wrong, in words, the worst first; empty when nothing is. */
    alarms: string[];
}

/** One rise of a skill's XP. */
export interface Rise {
    tick: number;
    skill: string;
    xp: number;
}

/** The bot as the running phase's recording last showed it, and the XP it has gained in it. */
export interface Seen {
    tick: number;
    /** Ticks since the recording began, across logins. */
    passed: number;
    x: number;
    z: number;
    hp: number;
    maxHp: number;
    /** Prayer points left. */
    prayer: number;
    /** XP by skill. */
    xp: Record<string, number>;
    /** Base level by skill. */
    levels: Record<string, number>;
    /** Items in the pack by name, stacks counted whole. */
    pack: Record<string, number>;
    /** Free slots. */
    free: number;
    /** Every rise of a skill's XP since the recording began, oldest first. */
    rises: Rise[];
}

export interface NowPhase {
    name: string;
    runId: string | null;
    /** Still being played. */
    open: boolean;
    task: string;
    params: Record<string, unknown>;
    /** Its own log, as far as it is written. */
    events: readonly NowEvent[];
    startTick: number | null;
    startedAt: number;
}

export interface NowInput {
    plan: string;
    /** The route's leg, or `<leg>/<prep>`; null for a plan that runs by itself. */
    leg: string | null;
    /** The plan log. */
    events: readonly NowEvent[];
    /** The phase being played; between two, the one that ended last. */
    phase: NowPhase | null;
    /** The bot by that phase's recording, or by the one before while it has none yet. */
    seen: Seen | null;
    /** The runId of the phase the recording is of; null with `seen`. */
    seenOf: string | null;
    /** The bank as the run last logged it; null before that. */
    bank: Readonly<Record<string, number>> | null;
    /** Every name of a food. */
    foods: readonly string[];
    /** What the leg says of itself (plan-about.ts); null until it is read. */
    about: PlanAbout | null;
    /** The ticks each of the plan's fights spent on walking to its spot, by the phase's runId; the one being played too. */
    walked: Readonly<Record<string, number>>;
    /** The Slayer task as the run before this one had it: the gem says how many are left, not how many there were. */
    taskBefore: TaskBefore | null;
    /** What the run watchdog holds the pace against (leg-pace-logs.ts `loadPace`); null for a run that is no plan. */
    pace: PaceInput | null;
    /** A quest's step, as the best run played it: the phases it went through, in order. */
    questSteps: readonly string[] | null;
    /** The run's tick length in ms. */
    tickMs: number;
    /** The name of the place at a tile. */
    placeAt(x: number, z: number): string | null;
}

export interface TaskBefore {
    key: string;
    count: number;
    by: string | null;
}

export const count = (n: number): string => Math.round(n).toLocaleString('en');
/** A rate with one decimal under 100: "1.9". */
export const rate = (n: number): string => (Math.abs(n) < 100 ? n.toFixed(1) : count(n));
export const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;

export const str = (x: unknown): string | null => (typeof x === 'string' ? x : null);
export const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
export const obj = (x: unknown): Record<string, unknown> | null =>
    x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : null;

/**
 * The ticks played since the `from`th event of the plan log, across logins: a tick is the client's own count, which starts again
 * with each of them, so what each stretch added is summed. Null when that event has no tick.
 */
export function ticksSince({ events, phase, seen, seenOf }: NowInput, from: number): number | null {
    let last = num(events[from]?.tick);
    if (last === null) return null;
    let passed = 0;
    const at = (tick: number) => {
        passed += tick >= last! ? tick - last! : tick;
        last = tick;
    };
    const own = phase?.open === true && seen !== null && seenOf === phase.runId;
    const began = events.findLastIndex(e => e.type === 'phase-start');
    // The open phase's ticks are its recording's, all of them where it began after `from`.
    const whole = own && began > from;
    for (const e of events.slice(from + 1, whole ? began + 1 : undefined)) if (typeof e.tick === 'number') at(e.tick);
    if (whole) return passed + seen.passed;
    if (own && seen.tick >= last) at(seen.tick);
    return passed;
}
