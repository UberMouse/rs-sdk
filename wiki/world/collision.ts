// The SiteCollision place.ts picks stand tiles with, over the collision data bundled with the SDK, and
// the land check sources/connectors.ts adds to it. Importing it reads that data's zone and door rows
// (sdk/collision-data.ts; the tiles load on the first query), so place.ts and connectors.ts take the interface.
import { collisionPaths, SLASH_WEBS } from '../../conductor/actions/paths';
import { eachRow, readRows } from '../../sdk/collision-data';
import { initPathfinding, isZoneAllocated, setDoorCollision } from '../../sdk/pathfinding';
import * as rsmod from '../../server/vendor/rsmod-pathfinder';
import type { StepCollision } from './place';
import type { ReachCollision, WallEdit } from './reach';
import type { ConnectorCollision } from './sources/connectors';
import type { TeleportCollision } from './sources/dbrow-teleports';

/** A zone's key: its level and its 8x8 tile block. */
const zoneKey = (level: number, x: number, z: number): number => (level * 1024 + (x >> 3)) * 2048 + (z >> 3);

/** The collision data's zone rows: [level, x, z] end to end, x and z the zone's first tile. */
const zoneRows = readRows('zones');

/** The zones the collision data lists, as zoneKey. */
const dataZones = new Set<number>();
for (let i = 0; i < zoneRows.length; i += 3) dataZones.add(zoneKey(zoneRows[i]!, zoneRows[i + 1]!, zoneRows[i + 2]!));

export const siteCollision: ConnectorCollision = {
    // A tile in a zone with no collision data reads as walkable, but nothing is there to stand on.
    walkable: (level, x, z) => isZoneAllocated(level, x, z) && collisionPaths.walkable(level, x, z),
    // GameMap.reachedLoc (server/engine/src/engine/GameMap.ts:450) for a player of size 1, called as
    // Player.ts:1204 calls it: the loc's config width and length, its angle and shape, and its
    // forceapproach flags. The collision it tests comes from the rsmod instance pathfinding.ts fills.
    reached(from, loc) {
        initPathfinding();
        return rsmod.reached(
            loc.level,
            from.x,
            from.z,
            loc.x,
            loc.z,
            loc.width,
            loc.length,
            1,
            loc.rotation,
            loc.shape,
            loc.forceapproach,
        );
    },
    // initPathfinding also allocates every empty zone in x 2304-3392, z 2944-3584 on level 0 as open
    // (sdk/pathfinding.ts), so `walkable` holds there; only the data's own zones are land.
    land: (level, x, z) => dataZones.has(zoneKey(level, x, z)),
};

/** The zone rows as ReachCollision lists them, made on the first ask: only a graph or a fill over them reads it. */
let zoneList: [number, number, number][] | undefined;
const zones = (): [number, number, number][] =>
    (zoneList ??= Array.from({ length: zoneRows.length / 3 }, (_, i) => [
        zoneRows[i * 3]!,
        zoneRows[i * 3 + 1]!,
        zoneRows[i * 3 + 2]!,
    ]));

/** Every door the bundle lists, to wall again: edited takes each one's shape. */
const DOORS: WallEdit[] = [];
eachRow('doors', row => {
    DOORS.push({ tile: { level: row[0]!, x: row[1]!, z: row[2]! }, shape: row[3]!, angle: row[4]! });
});
let walling = false;

/** Whether a tile is new to `done`, which then holds it: each tile is edited once. */
function once(done: Set<string>, level: number, x: number, z: number): boolean {
    const key = `${level} ${x} ${z}`;
    if (done.has(key)) return false;
    done.add(key);
    return true;
}

/**
 * The collision the reach fill walks (reach.ts): siteCollision's queries, the zones the data lists, and
 * `canStep` (collisionPaths', the engine's line of walk between two tiles); and the line tests a teleport's
 * findsquare ring reads (sources/dbrow-teleports.ts), on the same rsmod instance. An edit runs on the rsmod
 * instance sdk/pathfinding.ts fills and is undone after, so nothing else in the process sees it.
 */
export const reachCollision: ReachCollision & TeleportCollision & Pick<StepCollision, 'walled'> = {
    ...siteCollision,
    get zones() {
        return zones();
    },
    canStep: collisionPaths.canStep,
    // As GameMap.ts isLineOfWalk and isLineOfSight call them.
    line(kind, level, x, z, tx, tz) {
        initPathfinding();
        return (kind === 'walk' ? rsmod.hasLineOfWalk : rsmod.hasLineOfSight)(level, x, z, tx, tz, 1, 1, 1, 1, 0);
    },
    edited(edits, f) {
        initPathfinding();
        const undo: (() => void)[] = [];
        const [closed, cleared] = [new Set<string>(), new Set<string>()];
        try {
            // The webs the walker slashes (conductor/actions/paths.ts SLASH_WEBS), which collisionPaths masks open
            // only on its first route: open for the fill, as the walk sees them. Inside a walled run they are open
            // already.
            for (const d of walling ? [] : SLASH_WEBS)
                if (!collisionPaths.walkable(d.level, d.x, d.z)) {
                    rsmod.changeLoc(d.x, d.z, d.level, 1, 1, d.blockrange, false, false);
                    undo.push(() => rsmod.changeLoc(d.x, d.z, d.level, 1, 1, d.blockrange, false, true));
                }
            // A gated door the bundle has open (sdk/pathfinding.ts masks every door it lists) is walled again
            // as the data placed it; one it left walled (a one-way door) stays so.
            // Inside a walled run each is walled already; walling it again would open it on the undo.
            for (const { tile } of walling ? [] : edits.close) {
                const { level, x, z } = tile;
                const d = collisionPaths.doorAt(level, x, z);
                if (!d || !once(closed, level, x, z)) continue;
                if (d.shape === 9 || d.shape === 10) {
                    // A ground-layer door (a diagonal door, a web): its whole tile. A diagonal door (shape 9) is closed
                    // the SDK's way, which also frees the tile it swings onto; a web (shape 10) has no such tile.
                    if (!collisionPaths.walkable(level, x, z)) continue;
                    if (d.shape === 9) {
                        setDoorCollision(d, true);
                        undo.push(() => setDoorCollision(d, false));
                    } else {
                        rsmod.changeLoc(x, z, level, 1, 1, d.blockrange, false, true);
                        undo.push(() => rsmod.changeLoc(x, z, level, 1, 1, d.blockrange, false, false));
                    }
                } else {
                    rsmod.changeWall(x, z, level, d.angle, d.shape, d.blockrange, false, true);
                    undo.push(() => rsmod.changeWall(x, z, level, d.angle, d.shape, d.blockrange, false, false));
                }
            }
            // An opened loc's tiles lose the loc flag (rsmod CollisionFlag.LOC), where they have it; a tile blocked
            // by anything else (water) stays blocked.
            for (const { tile, width, length } of edits.open)
                for (let x = tile.x; x < tile.x + width; x++)
                    for (let z = tile.z; z < tile.z + length; z++) {
                        if (
                            !rsmod.isFlagged(x, z, tile.level, rsmod.CollisionFlag.LOC) ||
                            !once(cleared, tile.level, x, z)
                        )
                            continue;
                        rsmod.changeLoc(x, z, tile.level, 1, 1, false, false, false);
                        undo.push(() => rsmod.changeLoc(x, z, tile.level, 1, 1, false, false, true));
                    }
            return f();
        } finally {
            for (const u of undo.toReversed()) u();
        }
    },
    // Inside a walled run a nested one runs as it is, so a caller can wall a batch once.
    walled(f) {
        if (walling) return f();
        return reachCollision.edited({ close: DOORS, open: [] }, () => {
            walling = true;
            try {
                return f();
            } finally {
                walling = false;
            }
        });
    },
};
