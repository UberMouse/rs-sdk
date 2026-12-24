// The split timer's clock: a pure fold of what a run left on disk (splits-logs.ts reads it) into ticks per leg of the
// route. How those stand against the reference run is split-pace.ts.

/** The record to beat on the public Iron Man hiscores (32h 16m 50s at 400 ms): the real run has to be maxed under this. */
export const TARGET_TICKS = 290_525;
/** Our own aim, under the record: 28 hours of 400 ms ticks. */
export const AIM_TICKS = 252_000;
/** The tick length every time on the panel is worked out at, whatever server the run is on. */
export const TICK_MS = 400;

// ---- the clock: logged-in ticks, and the leg each belongs to ----

/**
 * What the run's files say about its clock, in order (`at` is real time):
 * - play: a plan of `leg` starts. Every tick from there to the next leg's start is that leg's.
 * - tick: the client's own count, which starts at 0 with each login and goes on between plans.
 * - in, out: a client logs in; the bot is out of the world. `gone` is a client found dead, some time before.
 * - stopped: the supervisor ended. The bot is out if a new client follows.
 * - save: the account's playtime, the truth. `loose` is one that may have been taken in the middle of a plan.
 * - note: how far the run is at its last tick: its XP, or a phase of the leg's plan just done.
 */
export type Mark =
    | { at: number; kind: 'play'; leg: string }
    | { at: number; kind: 'tick'; tick: number }
    | { at: number; kind: 'in' | 'out' | 'gone' | 'stopped' }
    | { at: number; kind: 'save'; ticks: number; loose?: boolean }
    | { at: number; kind: 'note'; xp?: Xp; phase?: string };

/** XP by skill. */
export type Xp = Readonly<Record<string, number>>;

/** A note where the clock stood: `ticks` of `leg` were played by then. One without XP or phase closes a stretch of the leg. */
export interface TrailPoint {
    leg: string;
    ticks: number;
    xp?: Xp;
    phase?: string;
}

export interface RunCount {
    ticks: number;
    legs: Record<string, number>;
    /** Ticks from before the first leg seen here: an account that came with some. */
    before: number;
    /** The leg the last ticks went to. */
    current: string | null;
    /** The bot is in the world and the clock runs. */
    ticking: boolean;
    /** Milliseconds a tick takes while it runs; null when standing, or on a fast clock, which goes at no steady pace. */
    msPerTick: number | null;
    /** Logins since the last playtime read: each can hide up to LOGIN_ERROR ticks. */
    loginsUnchecked: number;
    /** The notes, in order, and the end of every stretch of a leg. */
    trail: TrailPoint[];
}

/** Ticks a login can be off by, counted from the logs: measured against the saves of c6fresh1's relogs (0 to 6 low). */
export const LOGIN_ERROR = 6;
/** Up to this many ticks before the first plan are the login's, and the first leg's; more came with the account. */
const LOGIN_TICKS = 100;
/** A playtime this far under the count is another account state loaded: the count starts again from it. */
const RELOADED = 1000;
/** Ticks a session needs before its own tick length is taken over TICK_MS. */
const RATE_TICKS = 50;

export interface CountOptions {
    now: number;
    /** The run's processes are alive: a session still open runs on to `now`. */
    alive: boolean;
    /** The marks' times pass with the ticks. Not on a fast clock, whose waits can't be read off a wall clock. */
    realTime: boolean;
}

interface Session {
    /** The run's ticks when its client's count was 0. */
    base: number;
    since: number;
    first: { at: number; tick: number } | null;
    last: { at: number; tick: number } | null;
    /** When the supervisor said it stopped, with nothing heard since. */
    stoppedAt: number | null;
    /** A playtime was read since its last tick: the next one is placed by it. */
    checked: boolean;
}

const noTicks = (): RunCount => ({
    ticks: 0,
    legs: {},
    before: 0,
    current: null,
    ticking: false,
    msPerTick: null,
    loginsUnchecked: 0,
    trail: [],
});

/** The tick length a session has shown; TICK_MS until it has shown enough. */
function msPerTick({ first, last }: Session): number {
    if (!first || !last || last.tick - first.tick < RATE_TICKS) return TICK_MS;
    return (last.at - first.at) / (last.tick - first.tick);
}

/** Folds the marks, in order, into the run's ticks and each leg's. */
export function countRun(marks: readonly Mark[], o: CountOptions): RunCount {
    let c = noTicks();
    let s: Session | null = null;

    const reach = (ticks: number) => {
        const d = ticks - c.ticks;
        c.ticks = ticks;
        if (c.current === null) c.before += d;
        else c.legs[c.current] = (c.legs[c.current] ?? 0) + d;
    };
    const login = (at: number): Session => {
        c.loginsUnchecked++;
        return { base: c.ticks, since: at, first: null, last: null, stoppedAt: null, checked: false };
    };
    /** Counts a session on to `at`, past its last tick on record. */
    const runOn = (session: Session, at: number) => {
        if (!o.realTime) return;
        const from = session.last ?? { at: session.since, tick: 0 };
        const to = session.base + from.tick + Math.floor((at - from.at) / msPerTick(session));
        if (to > c.ticks) reach(to);
    };

    for (const m of marks) {
        switch (m.kind) {
            case 'play':
                // what passed since the last leg's last tick is still that leg's, as a save here would have it
                if (s) runOn(s, m.at);
                if (c.current === null && c.before <= LOGIN_TICKS) {
                    c.legs[m.leg] = c.before;
                    c.before = 0;
                }
                if (c.current !== null) c.trail.push({ leg: c.current, ticks: c.legs[c.current] ?? 0 });
                c.current = m.leg;
                c.legs[m.leg] ??= 0;
                break;
            case 'note':
                if (c.current === null) break;
                c.trail.push({
                    leg: c.current,
                    ticks: c.legs[c.current] ?? 0,
                    ...(m.xp && { xp: m.xp }),
                    ...(m.phase && { phase: m.phase }),
                });
                break;
            case 'tick':
                if (!s || (s.last && m.tick < s.last.tick)) s = login(m.at);
                // a save read since the last tick may be further on: the login took ticks the client did not count
                reach(Math.max(c.ticks, s.base + m.tick));
                if (s.checked) s.base = c.ticks - m.tick;
                s.checked = false;
                s.last = { at: m.at, tick: m.tick };
                s.first ??= s.last;
                s.stoppedAt = null;
                break;
            case 'in':
                s = login(m.at);
                break;
            case 'out':
            case 'gone':
                if (s) runOn(s, m.kind === 'gone' ? (s.stoppedAt ?? m.at) : m.at);
                s = null;
                break;
            case 'stopped':
                if (s) s.stoppedAt = m.at;
                break;
            case 'save':
                if (m.loose && m.ticks < c.ticks) break;
                if (m.ticks < c.ticks - RELOADED) {
                    c = noTicks();
                    s &&= { ...login(m.at), base: m.ticks };
                }
                reach(m.ticks);
                c.loginsUnchecked = 0;
                if (s) s.checked = true;
                break;
        }
    }
    if (s && o.alive) {
        runOn(s, o.now);
        c.ticking = true;
        c.msPerTick = o.realTime ? msPerTick(s) : null;
    } else if (s?.stoppedAt) runOn(s, s.stoppedAt);
    return c;
}
