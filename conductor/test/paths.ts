// Pathfinders for unit tests, in place of the SDK's collision data (actions/paths.ts): no 23 MB load,
// and routes a test chooses.
import { reachCollision } from '../../wiki/world/collision';
import { locSizes } from '../../wiki/world/place';
import { readConfigs } from '../../wiki/world/sources/configs';
import { Grid } from '../../wiki/world/test/grid';
import { INTERIM_REASON } from '../actions/walk';
import type { DoorInfo, Pathfinder, PathResult, Waypoint } from '../actions/paths';
import { CONNECTORS } from '../lib/connectors';
import { walkGraph, type WalkWorld } from '../lib/walk-graph';
import { WORLD } from '../lib/world-index';

export type Router = (
    from: Waypoint,
    to: { x: number; z: number },
    avoid: readonly DoorInfo[],
    /** The tiles NPCs stand on (the walker's `occupied`), empty when it passed none. */
    occupied?: readonly { x: number; z: number }[],
) => PathResult;

export interface FakePaths extends Pathfinder {
    /** Every findPath call, in order. */
    readonly queries: {
        from: Waypoint;
        to: { x: number; z: number };
        avoid: DoorInfo[];
        occupied: { x: number; z: number }[];
    }[];
}

/** A door the collision data would know, on level 0 by default. */
export const door = (x: number, z: number, level = 0): DoorInfo => ({
    level,
    x,
    z,
    shape: 0,
    angle: 0,
    blockrange: false,
});

/**
 * Routes from `router`, with `doors` as the doors it knows: one on a waypoint's tile or a cardinal
 * neighbour is along the route, as sdk/pathfinding.ts finds them. Every tile is walkable unless
 * `blocked` says otherwise.
 */
export function fakePaths(
    router: Router,
    doors: DoorInfo[] = [],
    blocked: (x: number, z: number) => boolean = () => false,
    /** True when a one-tile step from (x, z) by (dx, dz) is cut by a wall on the edge. */
    cutEdge: (x: number, z: number, dx: number, dz: number) => boolean = () => false,
): FakePaths {
    const queries: FakePaths['queries'] = [];
    const at = (level: number, x: number, z: number) => doors.find(d => d.level === level && d.x === x && d.z === z);
    return {
        queries,
        findPath(from, to, avoid, occupied = []) {
            queries.push({ from, to, avoid: [...avoid], occupied: [...occupied] });
            return router(from, to, avoid, occupied);
        },
        doorsAlong(waypoints) {
            const found: DoorInfo[] = [];
            for (const wp of waypoints)
                for (const [dx, dz] of [
                    [0, 0],
                    [0, 1],
                    [0, -1],
                    [1, 0],
                    [-1, 0],
                ] as const) {
                    const d = at(wp.level, wp.x + dx, wp.z + dz);
                    if (d && !found.includes(d)) found.push(d);
                }
            return found;
        },
        doorAt: at,
        walkable: (_level, x, z) => !blocked(x, z),
        canStep: (_level, x, z, dx, dz) => !blocked(x + dx, z + dz) && !cutEdge(x, z, dx, dz),
    };
}

/** Open ground: one straight leg to the destination. */
export const straightPaths = (): FakePaths =>
    fakePaths((from, to) => ({ success: true, reachedDestination: true, waypoints: [{ ...to, level: from.level }] }));

type Tile = { x: number; z: number };

/**
 * `routes`, and the tiles the way from `at` to a click on one of its routes bends at (`walking`'s `turns`): the client
 * walks to a click by its own path, which bends where the route does. A waypoint clicked but not yet reached is still
 * one of them.
 */
export function turning(routes: FakePaths): { paths: FakePaths; turns: (to: Tile, at: Tile) => Tile[] } {
    const same = (a: Tile, b: Tile) => a.x === b.x && a.z === b.z;
    let route: Tile[] = [];
    let clicked = 0;
    return {
        paths: {
            ...routes,
            findPath: (...q) => {
                const r = routes.findPath(...q);
                const next = r.waypoints.map(({ x, z }) => ({ x, z }));
                // The same route asked for again (the walker's look at the client's way to a click) keeps its place.
                if (next.length !== route.length || next.some((t, i) => !same(t, route[i]!))) clicked = 0;
                route = next;
                return r;
            },
        },
        turns(to, at) {
            const end = route.findIndex((t, i) => i >= clicked && same(t, to));
            if (end < 0) return [];
            const bends = route.slice(clicked, end);
            clicked = end;
            return bends[0] && same(bends[0], at) ? bends.slice(1) : bends;
        },
    };
}

/** The sends of a walk without its long legs' interim hops (walkTo's INTERIM_REASON): one send per waypoint. */
export const withoutInterim = (sends: string[]): string[] => sends.filter(s => !s.startsWith(INTERIM_REASON));

let offMap: WalkWorld | undefined;
/**
 * A walk world (ActionContext.walkWorld) with nothing on the map a test's tiles are on: a walk plans no hop and is
 * walked on its plane, by the test's own routes, for a scripted world the world index's crossings would not match.
 */
export const noCrossings = (): WalkWorld =>
    (offMap ??= {
        graph: walkGraph({
            world: { features: [], connectors: [], gates: [], transports: [], crossings: [] },
            collision: new Grid(),
            size: locSizes(new Map()),
            opName: () => undefined,
        }),
        connectors: [],
        banks: [],
    });

let connectorsOnly: WalkWorld | undefined;
/**
 * The world index's walk world with its connectors and doors and none of its moves (crossing rows, gate jumps):
 * for a test of climbs whose scripted world has none of the stiles and shortcuts the index plans through on the way.
 */
export function onlyConnectors(): WalkWorld {
    if (connectorsOnly) return connectorsOnly;
    const configs = readConfigs('loc');
    return (connectorsOnly = {
        graph: walkGraph({
            world: { ...WORLD, crossings: [], gates: WORLD.gates.filter(g => !g.to && !g.landings && !g.opens) },
            collision: reachCollision,
            size: locSizes(configs),
            opName: (loc, op) => configs.get(loc)?.[`op${op}`]?.[0],
        }),
        connectors: CONNECTORS,
        banks: [],
    });
}
