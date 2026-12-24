// The routes of a walk on one plane: from the pathfinder, round the doors given up on, the NPCs in the way, shunned
// ground and the Wilderness.
import type { BotWorldState } from '../../../sdk/types';
import { chebyshev, UNDERGROUND_Z } from '../../lib/connectors';
import { npcBlocksPlayers } from '../../lib/packs';
import { shunnedEdges } from '../../lib/shunned';
import { isInWilderness, squareReachesWilderness, wildernessBorder } from '../../lib/wilderness';
import type { DoorInfo, PathResult, Waypoint } from '../paths';
import { canPayToll, TOLL_GATE_LOCS, TOLL_LEVEL } from '../toll';
import type { Point, Walk } from './legs';

/** Within this many tiles of the Wilderness a leg keeps to the route's own turns: how far a leg's path can bulge. */
export const WILDERNESS_MARGIN = 18;

/** A route's last waypoint; undefined for a failed or empty route. */
export const lastWaypoint = (p: PathResult) => (p.success ? p.waypoints.at(-1) : undefined);

/**
 * A route from where the bot stands now, around the doors this walk gave up on. One that crosses shunned ground
 * (lib/shunned.ts), or for a `tame` walk the Wilderness (it may not enter it), gives way to the one round it, where there is one.
 */
export function route(w: Walk): PathResult {
    const p = w.ctx.state().player;
    if (!p) return { success: false, waypoints: [], error: 'No player state available' };
    // Without the toll the Al Kharid gate is a wall: the route goes round it.
    const avoid = [...w.avoided.values()];
    if (p.level === TOLL_LEVEL && !canPayToll(w.ctx.state()))
        for (const g of TOLL_GATE_LOCS) {
            const door = w.paths.doorAt(TOLL_LEVEL, g.x, g.z);
            if (door && !avoid.includes(door)) avoid.push(door);
        }
    const from = { x: p.worldX, z: p.worldZ, level: p.level };
    const path = roundShunned(w, from, avoid, routeFrom(w, from, avoid, []));
    if (!w.tame || !path.waypoints.some(wp => isInWilderness(wp.level, wp.x, wp.z))) return path;
    return roundWilderness(w, from, avoid, path) ?? path;
}

/** How far from the walk's destination a route ends. */
const gapOf = (w: Walk, r: PathResult) => {
    const end = lastWaypoint(r);
    return end ? chebyshev(end, w.target) : Infinity;
};

/** The route `path` crosses shunned ground on its way to elsewhere: the one round it when that ends as near, else `path`. */
function roundShunned(w: Walk, from: Waypoint, avoid: DoorInfo[], path: PathResult): PathResult {
    const edges = shunnedEdges(from.level, from, w.target, path.waypoints);
    if (!edges.length) return path;
    const round = routeFrom(w, from, avoid, edges);
    return gapOf(w, round) <= Math.max(w.tolerance, gapOf(w, path)) ? round : path;
}

/** `path`, a route of `route`, crosses shunned ground on its way to elsewhere: the way round it ends farther off. */
export function throughShunned(w: Walk, path: PathResult): boolean {
    const p = w.ctx.state().player;
    return !!p && shunnedEdges(p.level, { x: p.worldX, z: p.worldZ }, w.target, path.waypoints).length > 0;
}

/**
 * The shortest route that keeps out of the Wilderness, for a walk whose shortest (`crossing`) goes through it, or
 * undefined when none ends as near the destination. It is walled off WILDERNESS_MARGIN tiles out, as far as a leg's
 * own path can stray from its route; where that leaves no way (the walk's start or destination is within the margin,
 * or the only way round runs inside it) at the edge itself, and the legs there stop at each turn (`stop`).
 */
function roundWilderness(w: Walk, from: Waypoint, avoid: DoorInfo[], crossing: PathResult): PathResult | undefined {
    const near = Math.max(w.tolerance, gapOf(w, crossing));
    for (const margin of [WILDERNESS_MARGIN, 0]) {
        // A wall between the bot and its destination would only shut it in or out.
        if (margin && [from, w.target].some(t => squareReachesWilderness(t.x, t.z, margin))) continue;
        const round = routeFrom(w, from, avoid, wildernessBorder(from.z >= UNDERGROUND_Z, margin));
        if (gapOf(w, round) <= near && !round.waypoints.some(wp => isInWilderness(wp.level, wp.x, wp.z))) return round;
    }
    return undefined;
}

/** The pathfinder's route from `from` with the `walled` tiles shut, and round the NPCs standing now. */
function routeFrom(
    w: Walk,
    from: Waypoint,
    avoid: DoorInfo[],
    walled: readonly { x: number; z: number }[],
): PathResult {
    // Round the NPCs standing now: the server's walk does not pass through them, so a route through one
    // leaves the bot where it stands. When they leave no route to where the open ground does reach (a doorway
    // one of them fills), the plain route is walked: it moves when they do.
    const occupied = npcTiles(w.ctx.state());
    if (occupied.length === 0) return w.paths.findPath(from, w.target, avoid, walled);
    const round = w.paths.findPath(from, w.target, avoid, [...walled, ...occupied]);
    if (round.success && round.reachedDestination !== false) return round;
    const plain = w.paths.findPath(from, w.target, avoid, walled);
    return plain.success && plain.reachedDestination !== false ? plain : round.success ? round : plain;
}

/**
 * The tiles the NPCs near the bot that block players (`blockwalk=all`; a cow or a guard is walked through) stand on (a larger NPC's whole footprint from its south-west tile). `x`/`z` are
 * the render position, which trails a moving NPC and is offset for a larger one: the route tile is `tileX`/`tileZ`.
 */
export function npcTiles(state: BotWorldState): Point[] {
    const out: Point[] = [];
    for (const n of state.nearbyNpcs ?? []) {
        if (!npcBlocksPlayers(n.id)) continue;
        const size = Math.max(1, n.size ?? 1);
        const sw = { x: n.tileX ?? n.x, z: n.tileZ ?? n.z };
        for (let dx = 0; dx < size; dx++) for (let dz = 0; dz < size; dz++) out.push({ x: sw.x + dx, z: sw.z + dz });
    }
    return out;
}

/** Tiles from `from` along `waypoints`, and on to `target` in a line where a partial route stops short. */
export function routeTiles(from: Point, waypoints: readonly Waypoint[], target: Point): number {
    let tiles = 0;
    let at = from;
    for (const wp of waypoints) {
        tiles += chebyshev(at, wp);
        at = wp;
    }
    return tiles + chebyshev(at, target);
}
