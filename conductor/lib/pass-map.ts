// The Underground Pass as sections: the tiles one can walk between without its next obstacle (server/content/scripts/
// quests/quest_upass). The walk graph does not know these obstacles, so a walk through is one section after another.
import { collisionPaths } from '../actions/paths';
import type { Tile } from './connectors';

/** A tile of each section, in the order a walk comes through them. */
const SEEDS = {
    entrance: [2494, 9716, 0],
    slide: [2470, 9723, 0],
    slideWest: [2462, 9723, 0],
    bridge: [2448, 9716, 0],
    rope: [2442, 9716, 0],
    swung: [2466, 9699, 0],
    gridEast: [2485, 9685, 0],
    grid: [2477, 9677, 0],
    traps: [2464, 9677, 0],
    cells: [2423, 9660, 0],
    cell: [2392, 9652, 0],
    tunnel: [2392, 9646, 0],
    cages: [2380, 9619, 0],
    cagesEast: [2390, 9620, 0],
    pipe: [2419, 9605, 0],
    boulder: [2411, 9605, 0],
    ruins: [2386, 9605, 0],
    temple: [2371, 9667, 0],
    platforms: [2173, 4725, 1],
} as const satisfies Record<string, readonly [x: number, z: number, level: number]>;

export type PassSection = keyof typeof SEEDS;
export const PASS_SECTIONS = Object.keys(SEEDS) as [PassSection, ...PassSection[]];

/** The spiked pit under the grid. */
const PIT = { minX: 2393, maxX: 2398, minZ: 9557, maxZ: 9562 };
export const inPit = (t: Tile): boolean =>
    t.level === 0 && t.x >= PIT.minX && t.x <= PIT.maxX && t.z >= PIT.minZ && t.z <= PIT.maxZ;

/** More tiles than the largest section has: a flood past it has leaked out through a wall the data lacks. */
const MOST_TILES = 4000;
const keyOf = (t: Tile) => `${t.level},${t.x},${t.z}`;

function flood(seed: Tile): string[] {
    const seen = new Set([keyOf(seed)]);
    const open = [seed];
    for (let t = open.pop(); t; t = open.pop()) {
        if (seen.size > MOST_TILES) throw new Error(`the Pass section at (${seed.x}, ${seed.z}) has no end`);
        for (const [dx, dz] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
        ] as const) {
            const next = { level: t.level, x: t.x + dx, z: t.z + dz };
            const key = keyOf(next);
            if (seen.has(key) || !collisionPaths.walkable(next.level, next.x, next.z)) continue;
            if (!collisionPaths.canStep(t.level, t.x, t.z, dx, dz)) continue;
            seen.add(key);
            open.push(next);
        }
    }
    return [...seen];
}

let index: ReadonlyMap<string, PassSection> | undefined;
/** The section a tile lies in; undefined on an obstacle, in the pit and outside the Pass. */
export function passSection(t: Tile): PassSection | undefined {
    index ??= new Map(
        PASS_SECTIONS.flatMap(name => {
            const [x, z, level] = SEEDS[name];
            return flood({ x, z, level }).map(key => [key, name] as const);
        }),
    );
    return index.get(keyOf(t));
}
