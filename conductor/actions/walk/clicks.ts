// What to click next: the farthest waypoint a leg may run to, and near the Wilderness a tile the client's own way to
// stays out of it.
import type { BotWorldState } from '../../../sdk/types';
import { chebyshev } from '../../lib/connectors';
import { isInWilderness } from '../../lib/wilderness';
import { type Point, posOf, tileKey, type Walk } from './legs';

/** How close an intermediate waypoint must be passed. */
export const WAYPOINT_PASS = 2;

/** The longest leg `legEnd` makes, in route tiles, and how much longer than its straight line. */
const LONG_LEG_TILES = 36;
const LONG_LEG_WIND = 1.4;

/** How far ahead of a state that trails a running bot may be: one and two ticks' run. */
const AHEAD_TILES = [2, 4] as const;

/**
 * The last click of this process's walks near the Wilderness, by player: a walk started while the bot is still on the
 * way to one (the one before it returned within its tolerance, timed out or was cut off) checks its own first click
 * from there too. Kept for LAST_CLICK_TICKS, the longest leg at walking pace.
 */
const lastClicks = new Map<string, { tile: Point; tick: number }>();
const LAST_CLICK_TICKS = 40;

/** Notes a click of the walk, for the next one's first (stillHeading). */
export function noteClick(player: string, tile: Point, tick: number): void {
    lastClicks.set(player, { tile, tick });
}

/** Forgets every player's last click (for tests: the memory is the process's). */
export function forgetClicks(): void {
    lastClicks.clear();
}

/** The click the player of `s` may still be walking to. */
export function stillHeading(s: BotWorldState): Point | undefined {
    const c = lastClicks.get(s.player?.name ?? '');
    if (!c || c.tick > s.tick || s.tick - c.tick > LAST_CLICK_TICKS) return undefined;
    return chebyshev(posOf(s.player!), c.tile) > 0 ? c.tile : undefined;
}

/**
 * The waypoint of `path` to click from `from`, at `first` or later: the farthest one, as the client's own path takes the
 * turns between. A click costs a tick when it lands on an odd tile or late, and cancels a make or is lost in a cast's
 * delay. The leg stays within LONG_LEG_TILES of route and `inScene` (a click outside the client's scene stops at its
 * edge), is not so winding that running the straight line's ticks (awaitLeg's limit) would not cover it, and stops at
 * a `stop` waypoint and at the one before it. A waypoint the bot stands on is passed, unless it is the last.
 */
export function legEnd(
    from: Point,
    path: readonly Point[],
    first: number,
    stop: (wp: Point) => boolean,
    inScene: (wp: Point) => boolean,
): number {
    let i = first;
    while (i < path.length - 1 && chebyshev(from, path[i]!) === 0) i++;
    let tiles = chebyshev(from, path[i]!);
    for (; i < path.length - 1; i++) {
        const next = path[i + 1]!;
        tiles += chebyshev(path[i]!, next);
        if (stop(path[i]!) || stop(next) || !inScene(next)) break;
        if (tiles > LONG_LEG_TILES || tiles > chebyshev(from, next) * LONG_LEG_WIND + WAYPOINT_PASS) break;
    }
    return i;
}

/** The tiles stepped on from `a` (excluded) to `b`, diagonally first and then straight. */
function tilesTo(a: Point, b: Point): Point[] {
    const out: Point[] = [];
    for (let t = a; t.x !== b.x || t.z !== b.z;) {
        t = { x: t.x + Math.sign(b.x - t.x), z: t.z + Math.sign(b.z - t.z) };
        out.push(t);
    }
    return out;
}

/** Where a bot shown at `from` and walking to `to` may already be: the tiles 2 and 4 steps along the client's way. */
export function aheadOf(w: Walk, from: Point, to: Point): Point[] {
    const level = w.ctx.state().player?.level ?? 0;
    const way: Point[] = [];
    let at = from;
    for (const wp of w.paths.findPath({ ...from, level }, to, []).waypoints) {
        way.push(...tilesTo(at, wp));
        at = wp;
    }
    return AHEAD_TILES.flatMap(n => way[n - 1] ?? []);
}

/** Whether the way the client would take by itself from `from` to a click on `to` enters the Wilderness. */
function strays(w: Walk, from: Point, to: Point): boolean {
    if (chebyshev(from, to) === 0) return false;
    const level = w.ctx.state().player?.level ?? 0;
    let at = from;
    for (const wp of w.paths.findPath({ ...from, level }, to, []).waypoints) {
        if (tilesTo(at, wp).some(t => isInWilderness(level, t.x, t.z))) return true;
        at = wp;
    }
    return false;
}

/**
 * The tile to click for a leg along `line` (the bot's tile, then the route's waypoints up to the one the leg is for):
 * the farthest tile of it that the client's way reaches from every one of `origins` (where the bot may be when the
 * click lands) without entering the Wilderness, with `passed` the waypoints of the line at or before it. Undefined
 * when there is none. The line cuts across what the route walks round, so a tile of it may be a loc's or a wall's:
 * those are left out, as the client would walk to beside them by a way not checked here.
 */
export function safeClick(
    w: Walk,
    line: readonly Point[],
    origins: readonly Point[],
    inScene: (p: Point) => boolean,
): { tile: Point; passed: number } | undefined {
    const tiles = line.slice(1).flatMap((to, i) => {
        const steps = tilesTo(line[i]!, to);
        return steps.map((tile, k) => ({ tile, passed: k === steps.length - 1 ? i + 1 : i }));
    });
    const from = [...new Map(origins.map(o => [tileKey(o), o])).values()];
    const level = w.ctx.state().player?.level ?? 0;
    return tiles.findLast(
        ({ tile }) => inScene(tile) && w.paths.walkable(level, tile.x, tile.z) && from.every(o => !strays(w, o, tile)),
    );
}
