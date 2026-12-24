// Ported from sdk/index.ts findPath @ ca34325e7, over sdk/pathfinding.ts @ d80066c78.
// The routes the walkTo op plans with. sdk.findPath reads the player from the SDK's state and the doors
// to avoid from the SDK session; here both are arguments, so the op passes its own state and the doors
// it has given up on, and a test passes a Pathfinder of its own instead of the collision data.
// sdk/pathfinding.ts reads that data (28 MB of JSON, row by row: sdk/collision-data.ts) on the first query, when the
// collision index and door index build (about half a second); the Pathfinder is synchronous.
// The world index (wiki/world.json) and the loc configs are NOT read at
// import: `bun run world` imports this module through wiki/world/collision.ts, and a stale index must not throw
// there. They are read on the first query of unindexedDoors() (see it). The import cycle paths -> walker-doors ->
// actions/toll / wiki/world/reach is safe only because every use is at call time, none at top level.
import { statSync } from 'node:fs';
import { eachRow } from '../../sdk/collision-data';
import * as rsmod from '../../server/vendor/rsmod-pathfinder';
import {
    type DoorInfo,
    findDoorsAlongPath,
    findLongPath,
    getDoorAt,
    initPathfinding,
    isTileWalkable,
    isZoneAllocated,
    setDoorCollision,
} from '../../sdk/pathfinding';
import { chebyshev } from '../lib/util';
import { isWalkerDoor } from '../lib/walker-doors';
import { sharedFreshWorld } from '../../wiki/world/load';
import { WORLD_JSON } from '../../wiki/world/paths';
import { readConfigs } from '../../wiki/world/sources/configs';
import type { Gate } from '../../wiki/world/types';

export type { DoorInfo };
export type Waypoint = { x: number; z: number; level: number };

/** As sdk.findPath answers: `reachedDestination` false is a partial route that stops short. */
export interface PathResult {
    success: boolean;
    waypoints: Waypoint[];
    reachedDestination?: boolean;
    error?: string;
}

export interface Pathfinder {
    /**
     * A route from `from` to `to` on the one plane of `from.level`: it knows the doors, but no stairs or moves (the way
     * with those is lib/walk-graph.ts planWay). It goes round the doors in `avoid` and the tiles in
     * `occupied` (where blockwalk NPCs stand now: the collision data cannot know them, and the server's walk
     * does not pass through them; and the line the walk walls the Wilderness off with). Tiles that are `from` or
     * `to` are never blocked.
     */
    findPath(
        from: Waypoint,
        to: { x: number; z: number },
        avoid: readonly DoorInfo[],
        occupied?: readonly { x: number; z: number }[],
    ): PathResult;
    /** The doors a route crosses or steps beside, in route order. */
    doorsAlong(waypoints: readonly Waypoint[]): DoorInfo[];
    /** The door the collision data knows at that tile. */
    doorAt(level: number, x: number, z: number): DoorInfo | undefined;
    /** No wall or loc blocks the tile. */
    walkable(level: number, x: number, z: number): boolean;
    /**
     * A single step of one tile from (x, z) by (dx, dz) is open: the engine's line-of-walk test between the
     * two tiles, so a wall or fence on their shared edge, a corner wall on a diagonal step, or a blocked
     * destination refuses it. `walkable` alone says nothing about the edge between two tiles.
     */
    canStep(level: number, x: number, z: number, dx: number, dz: number): boolean;
}

/**
 * Every closed slashable web (loc 733 `bigweb_slashable`, from server/content/maps/*.jm2; the `webwall` loc 1810
 * is placed on no map). A web fills its tile (ground-layer collision, blockwalk) until slashed, when it becomes
 * `bigweb_slashed` (no collision) for 100 ticks, so the walk treats it like a closed door: the route may run
 * through its tile and the walk slashes it open on the way (walk/doors.ts). Masked open in the collision index and known as
 * doors (sdk/collision-data.json lists every door, the diagonal ones included, since the rev 291 refresh).
 */
const slashWeb = (level: number, x: number, z: number, angle: number): DoorInfo => ({
    level,
    x,
    z,
    shape: 10,
    angle,
    blockrange: true,
});
export const SLASH_WEBS: readonly DoorInfo[] = [
    slashWeb(0, 2565, 3124, 2),
    slashWeb(0, 2569, 3118, 1),
    slashWeb(0, 2570, 3118, 1),
    slashWeb(0, 2574, 3124, 0),
    slashWeb(0, 2654, 9766, 3),
    slashWeb(0, 3030, 3852, 2),
    slashWeb(0, 3083, 3833, 2),
    slashWeb(0, 3093, 3957, 0),
    slashWeb(0, 3095, 3957, 0),
    slashWeb(0, 3115, 3859, 1),
    slashWeb(0, 3147, 3727, 1),
    slashWeb(0, 3158, 3951, 1),
    slashWeb(0, 3163, 3736, 0),
    slashWeb(0, 3183, 3733, 1),
    // Varrock Sewers, the way to the moss giants.
    slashWeb(0, 3210, 9898, 1),
];

/** A gate row's door as the pathfinder lists one. */
export const gateDoor = (g: Gate): DoorInfo => ({ ...g.tile, shape: g.shape, angle: g.angle, blockrange: true });

/** The walker doors among `gates` (isWalkerDoor) not in `listed` (`level,x,z` keys of the SDK's door list), once each. */
export function deriveUnindexedDoors(
    gates: readonly Gate[],
    listed: ReadonlySet<string>,
    opName: (loc: string, op: number) => string | undefined,
): DoorInfo[] {
    const found = new Map<string, DoorInfo>();
    for (const g of gates) {
        const { level, x, z } = g.tile;
        const key = `${level},${x},${z}`;
        if (listed.has(key) || found.has(key) || !isWalkerDoor(g, opName)) continue;
        found.set(key, gateDoor(g));
    }
    return [...found.values()];
}
/** Cache of the derived doors; unset until a derivation succeeds. */
let unindexed: readonly DoorInfo[] | undefined;
/** Test seam: how the world index's gates and the loc configs are read. */
export const unindexedSources = {
    load: (): { gates: readonly Gate[]; opName: (loc: string, op: number) => string | undefined } => {
        const gates = sharedFreshWorld().gates;
        const configs = readConfigs('loc');
        return { gates, opName: (loc, op) => configs.get(loc)?.[`op${op}`]?.[0] };
    },
    /** What the index file is now: another value once it was written, made or removed. */
    stamp: (): string => {
        const file = statSync(WORLD_JSON, { throwIfNoEntry: false });
        return file ? `${file.mtimeMs}:${file.size}` : 'none';
    },
};
/** The index file's stamp at the last failed read; unset while none failed. */
let failedOn: string | undefined;
/**
 * Wall doors the world index lists (wiki/world gates) as ones the walker opens (isWalkerDoor: the rows walkGraph's `doors`
 * are made of, Open or Unlock), that sdk/collision-data.json leaves out of its door list: their wall stays in the
 * collision, so a route from beside one finds nothing and the walk ends `no-path` with "no waypoints". Masked open and
 * known as doors like the SDK's own; a door whose Open or Unlock the game refuses (locked, a quest gate) is given up
 * on by the walk and routed around as any other. A tile the SDK lists is never derived, its one-way doors (which it
 * keeps walled on purpose) included. The world index holds one today: the Troll Stronghold prison door (2848, 10107) on
 * level 1 (quests/quest_troll/scripts/quest_troll.rs2:222; Unlock, free with the quest at stage 30 or past, else it asks
 * for the Prison key), the way from the stairs down from the generals' level (2843, 10108) to the stairs to the cells
 * (2852, 10107). Every other gate row missing from the SDK list is a move (a jump, a diagonal or item-on-loc door, a
 * roll) that cross.ts makes, or a wall the walker does not open. Derived on first use (a few ms), cached once it
 * succeeds. Returns [] when the index is missing or stale, with one `[unindexed-doors]` warning; it is read again only
 * once the file has changed. (A read parses 8 MB and hashes server/content, and a route asks this for every tile.)
 */
export function unindexedDoors(): readonly DoorInfo[] {
    if (unindexed) return unindexed;
    const stamp = unindexedSources.stamp();
    if (stamp === failedOn) return [];
    try {
        const { gates, opName } = unindexedSources.load();
        const listed = new Set<string>();
        eachRow('doors', row => listed.add(`${row[0]},${row[1]},${row[2]}`));
        return (unindexed = deriveUnindexedDoors(gates, listed, opName));
    } catch (e) {
        // No index, or a stale one (`bun run world` runs on the previous build's index, or none): derive nothing so that
        // run does not throw. A rebuilt index is picked up by a later call (maskWebs retries).
        failedOn = stamp;
        console.warn(`[unindexed-doors] not derived: ${e instanceof Error ? e.message : String(e)}`);
        return [];
    }
}
const unindexedAt = (level: number, x: number, z: number) =>
    unindexedDoors().find(d => d.level === level && d.x === x && d.z === z);
let websOpenDone = false;
let unindexedMasked = false;
/**
 * Unblocks the SLASH_WEBS (once) and unindexedDoors() tiles after the SDK's own door index has been built; the derived
 * set is retried on a later call while it was not available.
 */
function maskWebs(): void {
    initPathfinding();
    if (!websOpenDone) {
        websOpenDone = true;
        for (const d of SLASH_WEBS) rsmod.changeLoc(d.x, d.z, d.level, 1, 1, d.blockrange, false, false);
    }
    if (unindexedMasked) return;
    const doors = unindexedDoors();
    if (!unindexed) return;
    unindexedMasked = true;
    for (const d of doors) setDoorCollision(d, false);
}
const sameDoor = (a: DoorInfo, b: DoorInfo) => a.level === b.level && a.x === b.x && a.z === b.z;
const isWeb = (d: DoorInfo) => SLASH_WEBS.some(e => sameDoor(e, d));
const webAt = (level: number, x: number, z: number) =>
    SLASH_WEBS.find(d => d.level === level && d.x === x && d.z === z);

/** A door of the SDK's index or one of SLASH_WEBS stands on the tile. */
const doorKnownAt = (level: number, x: number, z: number): boolean =>
    webAt(level, x, z) !== undefined || unindexedAt(level, x, z) !== undefined || getDoorAt(level, x, z) !== undefined;

/**
 * The route with a waypoint on each door's tile (any door of the SDK's index, a web, a diagonal door) and on the
 * tile before it. A route's waypoints are only where it turns, so a door in the middle of a straight run has none
 * near it, and the walk (which opens a door when a waypoint is beside it) would send one long leg through the
 * closed door: the client finds no route to a destination behind it and does not move. The first segment runs
 * from `from`, the bot's own tile. Example: the Varrock square alley's double door at (3212..3213, 3470).
 */
export function withDoorStops(waypoints: Waypoint[], from?: Waypoint): Waypoint[] {
    const out: Waypoint[] = [];
    for (const [i, b] of waypoints.entries()) {
        const a = i === 0 ? from : waypoints[i - 1];
        if (a && a.level === b.level) {
            const n = chebyshev(b, a);
            const at = (k: number): Waypoint => ({
                level: a.level,
                x: a.x + Math.round(((b.x - a.x) * k) / n),
                z: a.z + Math.round(((b.z - a.z) * k) / n),
            });
            for (let k = 1; k <= n; k++) {
                const t = at(k);
                if (!doorKnownAt(t.level, t.x, t.z)) continue;
                // Before it, then on it; the segment's own ends are waypoints already.
                const prev = at(k - 1);
                const last = out.at(-1);
                if (k > 1 && !(last && last.x === prev.x && last.z === prev.z)) out.push(prev);
                if (k < n) out.push(t);
            }
        }
        out.push(b);
    }
    return out;
}

/** sdk.findPath's default waypoint cap. */
const MAX_WAYPOINTS = 500;
/**
 * A partial route ending further than this (Manhattan) from the destination is a destination on
 * another plane (underground areas share level 0 at z + 6400), not one just past a gate (10-20 tiles).
 */
const OTHER_PLANE_TILES = 100;

/** A waypoint's tile and its four neighbours, where the SDK looks for a door along a route. */
const CROSS_OFFSETS = [
    [0, 0],
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
] as const;

/** Routes over the collision data bundled with the SDK, indexed on the first query. */
export const collisionPaths: Pathfinder = {
    findPath(from, to, avoid, occupied = []) {
        // Only the source zone must be known; the destination's may be past a gate not yet opened.
        if (!isZoneAllocated(from.level, from.x, from.z))
            return {
                success: false,
                waypoints: [],
                error: 'Source zone not allocated (no collision data for current position)',
            };
        maskWebs();
        // A web the walk gave up on is walled again for this query; the SDK re-walls only its own kind.
        const shut = avoid.filter(isWeb);
        // An occupied tile is walled for this query only, if it is open now (a tile with a wall or loc keeps its
        // flags) and its zone is allocated (walling an unallocated zone would allocate it, open, for every later query).
        const taken = occupied.filter(
            t =>
                !(t.x === from.x && t.z === from.z) &&
                !(t.x === to.x && t.z === to.z) &&
                isZoneAllocated(from.level, t.x, t.z) &&
                isTileWalkable(from.level, t.x, t.z),
        );
        let waypoints: Waypoint[];
        // The walls go up inside the try: this is synchronous (nothing else sees the map meanwhile), and a throw
        // midway still restores. Restoring a tile never walled is a no-op (an open tile has no loc flag to lose).
        try {
            for (const d of shut) rsmod.changeLoc(d.x, d.z, d.level, 1, 1, d.blockrange, false, true);
            for (const t of taken) rsmod.changeLoc(t.x, t.z, from.level, 1, 1, false, false, true);
            waypoints = findLongPath(
                from.level,
                from.x,
                from.z,
                to.x,
                to.z,
                MAX_WAYPOINTS,
                avoid.filter(d => !isWeb(d)),
            );
        } finally {
            for (const d of shut) rsmod.changeLoc(d.x, d.z, d.level, 1, 1, d.blockrange, false, false);
            for (const t of taken) rsmod.changeLoc(t.x, t.z, from.level, 1, 1, false, false, false);
        }
        if (waypoints.length === 0 && !isZoneAllocated(from.level, to.x, to.z))
            return {
                success: true,
                waypoints: [],
                reachedDestination: false,
                error: 'Destination zone not allocated - try walking toward it',
            };
        const last = waypoints.at(-1);
        const reachedDestination = last !== undefined && last.x === to.x && last.z === to.z;
        if (!reachedDestination && last) {
            const remaining = Math.abs(last.x - to.x) + Math.abs(last.z - to.z);
            if (remaining > OTHER_PLANE_TILES)
                return {
                    success: false,
                    waypoints: [],
                    error: `Destination (${to.x}, ${to.z}) is unreachable — path ends ${remaining} tiles away at (${last.x}, ${last.z}). The target may be underground or on a different plane that requires a ladder/stairs to access.`,
                };
        }
        return { success: true, waypoints: withDoorStops(waypoints, from), reachedDestination };
    },
    doorsAlong: waypoints => {
        // The door index fills on load, which findDoorsAlongPath alone does not trigger.
        maskWebs();
        const found = findDoorsAlongPath([...waypoints]);
        for (const wp of waypoints)
            for (const [dx, dz] of CROSS_OFFSETS) {
                const d = webAt(wp.level, wp.x + dx, wp.z + dz) ?? unindexedAt(wp.level, wp.x + dx, wp.z + dz);
                if (d && !found.some(f => sameDoor(f, d))) found.push(d);
            }
        return found;
    },
    doorAt: (level, x, z) => getDoorAt(level, x, z) ?? webAt(level, x, z) ?? unindexedAt(level, x, z),
    walkable: isTileWalkable,
    // The server's `lineofwalk` between the two tiles (hasLineOfWalk, as skill_firemaking's push_player uses it).
    canStep(level, x, z, dx, dz) {
        initPathfinding();
        return rsmod.hasLineOfWalk(level, x, z, x + dx, z + dz, 1, 1, 1, 1, 0);
    },
};
