// Ground a walk goes round where another way leads to its destination (actions/walk/route.ts), and no escape runs into
// (lib/epilogue.ts): what waits there costs more than the longer way. For ground with no way round it: `Way` (lib/way.ts).

export interface Tile {
    x: number;
    z: number;
}

/** Tiles from corner to corner, both included, on floor `level` (0 when absent; a dungeon's z tells it from the surface). */
export interface Box {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    level?: number;
}

export const inBox = (b: Box, level: number, { x, z }: Tile): boolean =>
    level === (b.level ?? 0) && x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;

/**
 * The reach of the two black dragons in the west of the Taverley Dungeon (wiki/places/taverley-dungeon.md, their spawns, wander and hunt
 * range). The Hellhounds' room has two ways out, this one and one to its east out of their reach; from the room's south this is the
 * shorter, by 5 run ticks in the median and 14 at most (learnings/hazards.md).
 */
export const BLACK_DRAGONS: Box = { minX: 2819, maxX: 2845, minZ: 9814, maxZ: 9836 };

const SHUNNED: readonly Box[] = [BLACK_DRAGONS];

/** The tile lies on shunned ground. */
export const isShunned = (level: number, t: Tile): boolean => SHUNNED.some(b => inBox(b, level, t));

const edgeOf = (b: Box): Tile[] => {
    const out: Tile[] = [];
    for (let x = b.minX; x <= b.maxX; x++) out.push({ x, z: b.minZ }, { x, z: b.maxZ });
    for (let z = b.minZ + 1; z < b.maxZ; z++) out.push({ x: b.minX, z }, { x: b.maxX, z });
    return out;
};

/** The tiles stepped on from `from` along the turns of a route: diagonally first and then straight. */
export function* stepsOf(from: Tile, turns: readonly Tile[]): Generator<Tile> {
    let at = from;
    for (const to of turns)
        while (at.x !== to.x || at.z !== to.z) {
            at = { x: at.x + Math.sign(to.x - at.x), z: at.z + Math.sign(to.z - at.z) };
            yield at;
        }
}

/** A route along `turns` from `from`, off the shunned ground, steps on it on the way or where it stops short. */
export const entersShunned = (level: number, from: Tile, turns: readonly Tile[]): boolean =>
    !isShunned(level, from) && [...stepsOf(from, turns)].some(t => isShunned(level, t));

/**
 * The tiles to wall off for a way round the shunned ground that the route `turns` from `from` to `target` crosses: its edges.
 * None where it crosses none, and never an edge round where the bot stands or goes to: that would only shut it in or out.
 */
export function shunnedEdges(level: number, from: Tile, target: Tile, turns: readonly Tile[]): Tile[] {
    const boxes = SHUNNED.filter(b => !inBox(b, level, from) && !inBox(b, level, target));
    if (!boxes.length) return [];
    const crossed = [...stepsOf(from, turns)].some(t => boxes.some(b => inBox(b, level, t)));
    return crossed ? boxes.filter(b => (b.level ?? 0) === level).flatMap(edgeOf) : [];
}
