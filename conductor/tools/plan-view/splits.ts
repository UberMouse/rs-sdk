// The path to max as a speedrunner's split timer: pure folds of what a run left on disk (splits-logs.ts reads it) into
// ticks per leg of the route, and those against the reference runs. No Node imports: the page folds with them too.

/** A finished run to compare with: its ticks, and each leg's, in the order it first played them; they add up to `ticks`. */
export interface ReferenceRun {
    name: string;
    ticks: number;
    legs: [leg: string, ticks: number][];
}

/** A part of the route (`ironman-2-fishing`) and its legs, in route order. */
export interface RoutePart {
    name: string;
    legs: string[];
}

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
 */
export type Mark =
    | { at: number; kind: 'play'; leg: string }
    | { at: number; kind: 'tick'; tick: number }
    | { at: number; kind: 'in' | 'out' | 'gone' | 'stopped' }
    | { at: number; kind: 'save'; ticks: number; loose?: boolean };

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
                c.current = m.leg;
                c.legs[m.leg] ??= 0;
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

/** The count `ms` later, for a page that ticks on between two answers. */
export function advance(c: RunCount, ms: number): RunCount {
    const n = c.msPerTick ? Math.floor(ms / c.msPerTick) : 0;
    if (c.current === null || n <= 0) return c;
    return { ...c, ticks: c.ticks + n, legs: { ...c.legs, [c.current]: (c.legs[c.current] ?? 0) + n } };
}

// ---- the legs against the reference runs ----

/** How a plan of a leg ended. `open`: it hasn't, or it was stopped from outside. `passed`: in a dead end the route goes on after, its goal unmet. */
export interface LegRunEnd {
    leg: string;
    /** A prep of the leg, not its own plan. */
    prep: boolean;
    status: 'done' | 'passed' | 'failed' | 'open';
    reason: string | null;
}

export interface SplitsInput {
    bot: string;
    parts: RoutePart[];
    references: ReferenceRun[];
    count: RunCount;
    /** Every plan run of a leg, in order. */
    runs: LegRunEnd[];
    /** The route has ended with nothing left to do. */
    complete: boolean;
}

/**
 * - playing: the leg the clock is on; stopped: that leg, with the bot not in the world.
 * - put-off: tried, not done, and another leg played since.
 * - passed: left with its goal unmet; the route goes on without it.
 * - met: never played, as the account already had what it is for.
 */
export type LegState = 'done' | 'playing' | 'stopped' | 'put-off' | 'passed' | 'met' | 'todo';

export interface SplitRow {
    leg: string;
    state: LegState;
    ticks: number;
    /** The best run's ticks for this leg; null when it never played it. */
    best: number | null;
    /** Ticks over (+) or under (-) the best run; null while that isn't known: a leg to come, or one still under. */
    delta: number | null;
    /** What the forecast still counts for it. */
    left: number;
    /** Done in fewer ticks than any reference run. */
    gold: boolean;
    /** Times its own plan was started. */
    tries: number;
    reason: string | null;
}

export interface SplitPart {
    name: string;
    rows: SplitRow[];
    ticks: number;
    best: number;
    /** What its legs add to the forecast's difference; null before any of them has been played. */
    delta: number | null;
    /** Every leg done or not needed. */
    done: boolean;
}

export interface SplitsView {
    best: ReferenceRun;
    parts: SplitPart[];
    ticks: number;
    /** Ticks so far + the best run's ticks for what is left. */
    forecast: number;
    /** The forecast against the best run's end: how far behind (+) or ahead (-) the run is. */
    delta: number;
    /** What the forecast leaves under TARGET_TICKS. */
    room: number;
    /** The same under AIM_TICKS. */
    aimRoom: number;
    legsDone: number;
    legsLeft: number;
}

/**
 * The leg that does the rest of one left in a dead end (`Leg.deadEnds`). What it plays comes off what the forecast still
 * counts for that one, which is settled once it is done. Null: no leg does, what needs it waits.
 */
export const TAKEN_OVER: Readonly<Record<string, string | null>> = {
    'fly-85': 'harpoon-99',
    'magic-to-66-blast': 'magic-to-66',
    'magic-to-66': 'magic-to-66-giants',
    'magic-to-66-rest': null,
    'yew-kit': 'fm-wc-99',
    'mortton-temple': 'entrana-glass',
    'magic-smithing-99': 'magic-smithing-rest',
    'own-laws': null,
    'herblore-to-slayer': 'herblore-99',
    'bone-yard-prayer': 'ghast-prayer',
    'magic-smithing-rest': 'smithing-furnace',
    'magic-casts': null,
};

/** Legs played beside the route, started by hand, that do the rest of one left in a dead end, as `TAKEN_OVER`'s do. */
const BESIDE: Readonly<Record<string, string>> = { 'magic-to-66-blast': 'magic-paladins' };
const restLegs = (leg: string): string[] => [TAKEN_OVER[leg], BESIDE[leg]].filter(l => l != null);

/** Holds the legs a run played that the route does not have: dropped from it since, or played beside it. */
export const OTHER_PART = 'outside the route';

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

/**
 * The run's legs against the best reference run, each with the same leg wherever either played it. A run that is itself
 * a reference is compared with the others. Null without one to compare with.
 */
export function splits(input: SplitsInput): SplitsView | null {
    const { count, runs } = input;
    const references = input.references.filter(r => r.name !== input.bot);
    const best = references.reduce<ReferenceRun | null>((a, r) => (a && a.ticks <= r.ticks ? a : r), null);
    if (!best) return null;
    const bestOf = new Map(best.legs);
    const fastest = new Map<string, number>();
    for (const [leg, ticks] of references.flatMap(r => r.legs))
        fastest.set(leg, Math.min(ticks, fastest.get(leg) ?? Infinity));

    const known = new Set(input.parts.flatMap(p => p.legs));
    const other = Object.keys(count.legs).filter(leg => !known.has(leg));
    const order = [...known, ...other];
    const own = Map.groupBy(
        runs.filter(r => !r.prep),
        r => r.leg,
    );

    const stateOf = (leg: string): LegState => {
        const played = count.legs[leg] !== undefined;
        const last = own.get(leg)?.at(-1);
        // a prep after the leg's own plan was done is the leg started again
        const again = last !== undefined && runs.findLast(r => r.leg === leg) !== last;
        if (last?.status === 'done' && !again) return 'done';
        if (input.complete) return played ? 'done' : 'met';
        if (leg === count.current && (last?.status !== 'passed' || again)) return count.ticking ? 'playing' : 'stopped';
        if (!played) return 'todo';
        // Stopped from outside, and the route went on to a later leg: a route starts at its first leg not met, so this was.
        // A leg outside the route says nothing of that.
        const cutOff = last?.status === 'open' ? runs.lastIndexOf(last) : runs.length;
        if (runs.slice(cutOff + 1).some(r => known.has(r.leg) && order.indexOf(r.leg) > order.indexOf(leg)))
            return 'done';
        if (last?.status !== 'passed') return 'put-off';
        return restLegs(leg).some(l => own.get(l)?.at(-1)?.status === 'done') ? 'done' : 'passed';
    };
    const states = new Map(order.map(leg => [leg, stateOf(leg)]));
    // The route takes its legs in order and leaves out those it finds met without a word. So a leg never played before
    // the furthest one played was met, unless a leg left open comes before it: then it may be waiting for that one.
    const furthest = order.findLastIndex(leg => known.has(leg) && count.legs[leg] !== undefined);
    for (const [i, leg] of order.entries()) {
        const state = states.get(leg)!;
        if (i >= furthest || state === 'put-off' || state === 'passed') break;
        if (state === 'todo') states.set(leg, 'met');
    }

    // Below Magic 66 the route silently skips the Guild. Once Agility starts, only the late visit can buy the runes.
    // Infer both states first so a skipped late visit settles the early one too.
    const early = 'guild-runes-teleport';
    const late = 'guild-runes-teleport-late';
    const visit = states.get(late);
    const deferred = known.has(early) && known.has(late) && count.legs[early] === undefined;
    if (deferred) states.set(early, visit === 'done' || visit === 'met' ? 'met' : 'todo');

    const row = (leg: string): SplitRow | null => {
        const state = states.get(leg)!;
        const ticks = count.legs[leg] ?? 0;
        const b = bestOf.get(leg) ?? null;
        if (b === null && (state === 'todo' || state === 'met')) return null;
        const over = ticks - (b ?? 0);
        const settled = state === 'done' || state === 'met';
        const last = own.get(leg)?.at(-1);
        let restPlayed = last?.status === 'passed' ? sum(restLegs(leg).map(l => count.legs[l] ?? 0)) : 0;
        if (deferred && leg === early) restPlayed = count.legs[late] ?? 0;
        return {
            leg,
            state,
            ticks,
            best: b,
            delta: settled || (state !== 'todo' && over > 0) ? over : null,
            left: settled ? 0 : Math.max(0, -over - restPlayed),
            gold: state === 'done' && last?.status !== 'passed' && ticks < (fastest.get(leg) ?? 0),
            tries: own.get(leg)?.length ?? 0,
            reason: last?.reason ?? null,
        };
    };

    const parts = [...input.parts, { name: OTHER_PART, legs: other }].flatMap((p): SplitPart[] => {
        const rows = p.legs.flatMap(leg => row(leg) ?? []);
        if (!rows.length) return [];
        const ticks = sum(rows.map(r => r.ticks));
        const bestTicks = sum(rows.map(r => r.best ?? 0));
        return [
            {
                name: p.name,
                rows,
                ticks,
                best: bestTicks,
                delta: rows.every(r => r.state === 'todo') ? null : ticks + sum(rows.map(r => r.left)) - bestTicks,
                done: rows.every(r => r.state === 'done' || r.state === 'met'),
            },
        ];
    });
    const rows = parts.flatMap(p => p.rows);
    const forecast = count.ticks + sum(rows.map(r => r.left));
    const legsDone = rows.filter(r => r.state === 'done' || r.state === 'met').length;
    return {
        best,
        parts,
        ticks: count.ticks,
        forecast,
        delta: forecast - best.ticks,
        room: TARGET_TICKS - forecast,
        aimRoom: AIM_TICKS - forecast,
        legsDone,
        legsLeft: rows.length - legsDone,
    };
}
