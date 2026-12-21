// L2 of docs/setup-quality.md: a walk or travel leg measured against the shortest route. Pure: samples (a game tick
// and a tile each) and a route estimator in, a verdict out; conductor/lib/run-watchdog.ts raises the `detour` signal
// from it while a travel or bank phase runs, and conductor/tools/time-share.ts runs the same over a finished plan's
// recordings. Ticks are game ticks (`state.tick`): the wall clock stretches over a VM suspend, the tick count does not.
//
// A leg runs from where its phase started to the phase's destination. At each sample the leg's projected length is
// the ticks spent so far plus the estimated ticks still to go from where the bot stands. The leg is a detour when
//
//   over-route  the projection is over DETOUR_RATIO times the estimate made at the start (plus DETOUR_SLACK_TICKS, so a
//               short leg's noise is no finding): the bot is going somewhere other than the shortest way
//   long        the projection is at least LONG_LEG_TICKS, on a leg the plan has run before (same task and destination
//               as an earlier completed leg of this plan run): the first trip to a far place is the plan's setup, a
//               repeat of it is the loop's own cost, minutes of game time spent walking every cycle; the phase's place
//               is wrong (a bank, a spot, a master far from where the plan works) and a plan should change where it
//               stands, not walk it faster
//
// XP on the way (an agility shortcut) is incidental on a leg: a walking phase's XP is not work, so it never ends one.
import type { Account } from './account';
import { CONNECTORS, chebyshev, MAX_HOPS, type Tile } from './connectors';
import { configId } from './packs';
import { nearestWay } from './walk-graph';
import { SKILLS } from '../../wiki/world/model/server';

/** The estimated run ticks between two tiles by the shortest way, or undefined when no way is known. */
export type LegEstimator = (from: Tile, to: Tile) => number | undefined;

/** A leg is a detour when it projects over this many times the shortest route. */
export const DETOUR_RATIO = 1.5;
/** ...by more than this many ticks (a few steps of noise on a short walk). */
export const DETOUR_SLACK_TICKS = 100;
/** A leg that projects this many ticks (3 game minutes at 400 ms) is a finding by its length alone. */
export const LONG_LEG_TICKS = 450;
/** A walk ending within this many tiles of its destination (the task's own tolerance, when it has one) has arrived. */
export const ARRIVED_TILES = 3;

export interface Sample {
    tick: number;
    x: number;
    z: number;
    level: number;
}

export interface LegVerdict {
    kind: 'over-route' | 'long';
    /** The sample the verdict first held at. */
    at: Sample;
    from: Sample;
    to: Tile;
    /** Ticks from the leg's start to `at`. */
    elapsed: number;
    /** The shortest-route estimate from the leg's start; absent when no way is known. */
    estimate?: number;
    /** `elapsed` plus the estimate from `at` to the destination (just `elapsed` when unknown). */
    projected: number;
    /** Tiles moved from sample to sample up to `at` (a lower bound: the walk between samples is not seen). */
    tiles: number;
}

const tileOf = (s: Sample): Tile => ({ x: s.x, z: s.z, level: s.level });
const arrived = (s: Sample, to: Tile, tolerance: number) =>
    s.level === to.level && chebyshev(tileOf(s), to) <= tolerance;

/**
 * The first sample at which the leg to `to` is a detour, or null. `samples` run in tick order from the leg's start.
 * With no estimate for the leg the `long` rule alone applies, on the ticks spent. `repeated` is whether the plan run
 * has completed a leg of this task to this destination before: only then can the leg be `long`.
 */
export function legVerdict(
    samples: readonly Sample[],
    to: Tile,
    estimate: LegEstimator,
    tolerance = ARRIVED_TILES,
    repeated = false,
): LegVerdict | null {
    const from = samples[0];
    if (!from) return null;
    const start = estimate(tileOf(from), to);
    let tiles = 0;
    for (let i = 0; i < samples.length; i++) {
        const at = samples[i]!;
        if (i > 0) {
            const prev = samples[i - 1]!;
            // a jump no run covers in the ticks between the samples is a teleport or a staircase: not walked
            const step = chebyshev(tileOf(prev), tileOf(at));
            if (prev.level === at.level && step <= (at.tick - prev.tick) * 2 + 2) tiles += step;
        }
        const elapsed = at.tick - from.tick;
        const left = arrived(at, to, tolerance) ? 0 : i === 0 ? start : estimate(tileOf(at), to);
        const projected = elapsed + (left ?? 0);
        const make = (kind: LegVerdict['kind']): LegVerdict => ({
            kind,
            at,
            from,
            to,
            elapsed,
            ...(start !== undefined && { estimate: start }),
            projected,
            tiles,
        });
        if (start !== undefined && projected > DETOUR_RATIO * start + DETOUR_SLACK_TICKS) return make('over-route');
        if (repeated && projected >= LONG_LEG_TICKS) return make('long');
        // the leg ends on arrival: a bank task's own work at the booth is no part of it
        if (left === 0) return null;
    }
    return null;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const tile = (v: unknown): Tile | null => {
    const o = (v ?? {}) as Record<string, unknown>;
    return num(o.x) && num(o.z) ? { x: o.x, z: o.z, level: num(o.level) ? o.level : 0 } : null;
};

/** Where a travel or bank phase's params send it, and how close counts as there; null for a task with no destination. */
export function destinationOf(task: string, params: unknown): { to: Tile; tolerance: number } | null {
    const p = (params ?? {}) as Record<string, unknown>;
    if (task === 'travel') {
        const to = tile(p.to);
        return to && { to, tolerance: num(p.tolerance) ? p.tolerance : ARRIVED_TILES };
    }
    if (task === 'bank') {
        const to = tile(p.area);
        const radius = (p.area as { radius?: unknown } | undefined)?.radius;
        return to && { to, tolerance: num(radius) ? Math.max(radius, ARRIVED_TILES) : ARRIVED_TILES };
    }
    return null;
}

/** A leg a plan run has completed: its task (`travel` or `bank`) and destination. */
export interface DoneLeg {
    task: string;
    to: Tile;
}

/** Whether `done` holds a leg of `task` to the same tile as `to`. */
export const legRepeated = (done: readonly DoneLeg[], task: string, to: Tile): boolean =>
    done.some(l => l.task === task && l.to.x === to.x && l.to.z === to.z && l.to.level === to.level);

/** One line for a verdict, for a WATCHDOG line or a report; `minutes` formats ticks as game time. */
export function describeVerdict(v: LegVerdict, minutes: (ticks: number) => string): string {
    const leg = `leg (${v.from.x},${v.from.z}) to (${v.to.x},${v.to.z})`;
    const route =
        v.estimate === undefined ? 'no route known' : `shortest route ${minutes(v.estimate)} (${v.estimate} ticks)`;
    const spent =
        v.elapsed === 0 ? 'none spent yet' : `${minutes(v.elapsed)} spent (${v.elapsed} ticks, ${v.tiles} tiles)`;
    return `${leg} ${v.kind === 'long' ? 'is long' : 'wanders'}: ${route}; ${spent}, projected ${minutes(v.projected)} (${v.projected} ticks)`;
}

const key = (t: Tile, account: string) => `${account}|${t.level},${t.x},${t.z}`;

/** What of an account changes a route: its levels, coins and the objs it holds. */
const accountKey = (a: Account): string =>
    JSON.stringify([
        Object.entries(a.levels).sort(),
        a.coins,
        [...(a.held ?? [])].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)),
    ]);

/**
 * The route estimator the detour signal measures a leg against: the walker's own planner over the world index
 * (lib/walk-graph.ts nearestWay), at the account's own levels and items, in run ticks. `account` is read at each
 * estimate and the cache is keyed by the tile pair and the account's levels, coins and objs, so the figure follows
 * what the bot carries. The first estimate builds the walk graph (about a second) unless the process has walked already.
 */
export function legEstimator(account: () => Account): LegEstimator {
    const cache = new Map<string, number | undefined>();
    return (from, to) => {
        const a = account();
        const k = `${key(from, accountKey(a))}>${key(to, '')}`;
        if (cache.has(k)) return cache.get(k);
        let ticks: number | undefined;
        try {
            ticks = nearestWay(from, [to], { account: a, connectors: CONNECTORS, maxHops: MAX_HOPS })?.runTicks;
        } catch {
            ticks = undefined;
        }
        cache.set(k, ticks);
        return ticks;
    };
}

/**
 * An account for an estimate where the bot's state is not at hand (the watchdog tool reads logs): every skill at 99,
 * the coins and the objs a plan log's selection recorded in the pack (`inventory`: display name to count, as `select`
 * events write it). A way an account of this kind cannot cross gives no estimate, and the detour signal then judges
 * the leg by its length alone.
 */
export function accountOfPack(inventory: Readonly<Record<string, number>>): Account {
    const levels: Record<string, number> = {};
    for (const s of SKILLS) levels[s] = 99;
    const held = new Map<string, number>();
    let coins = 0;
    for (const [name, count] of Object.entries(inventory)) {
        if (/^coins$/i.test(name)) coins += count;
        const obj = name.toLowerCase().replace(/[ '-]/g, '_');
        if (configId('obj', obj) !== undefined) held.set(obj, (held.get(obj) ?? 0) + count);
    }
    return { levels, coins, held };
}
