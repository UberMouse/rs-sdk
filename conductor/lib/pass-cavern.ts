// The cavern past the skull door: rock platforms joined by collapsed bridges, and the floor under them that two
// tunnels lead to (server/content/scripts/quests/quest_upass/scripts/upass_obstacles.rs2, quest_upass.rs2). A slip on a
// bridge lands on the floor.
import { collisionPaths } from '../actions/paths';
import type { Tile } from './connectors';

export interface Crossing {
    loc: string;
    on: readonly [x: number, z: number];
    does: 'Cross' | 'Descend' | 'Ascend';
    from: Tile;
    to: Tile;
}

/** Each collapsed bridge and the axis it lies along; it is crossed from the tile before its first to the tile past its third. */
const BRIDGES: readonly (readonly [loc: 1 | 2, x: number, z: number, along: 'x' | 'z'])[] = [
    [2, 2123, 4582, 'z'],
    [2, 2126, 4566, 'x'],
    [2, 2143, 4604, 'x'],
    [2, 2147, 4583, 'x'],
    [2, 2156, 4582, 'x'],
    [2, 2161, 4599, 'z'],
    [2, 2123, 4616, 'z'],
    [2, 2160, 4625, 'z'],
    [2, 2161, 4654, 'z'],
    [2, 2121, 4686, 'x'],
    [2, 2155, 4704, 'z'],
    [2, 2164, 4686, 'x'],
    [1, 2127, 4592, 'z'],
    [1, 2136, 4584, 'x'],
    [1, 2142, 4562, 'z'],
    [1, 2127, 4610, 'x'],
    [1, 2148, 4614, 'x'],
    [1, 2161, 4637, 'z'],
    [1, 2162, 4663, 'z'],
    [1, 2145, 4717, 'z'],
    [1, 2154, 4690, 'z'],
    [1, 2155, 4718, 'z'],
    [1, 2158, 4724, 'x'],
];
const tile = (level: number, x: number, z: number): Tile => ({ level, x, z });
const DOWN = 'cavewalltunnel_upass_down';
const UP = 'cavewalltunnel_upass_up';

const CROSSINGS: readonly Crossing[] = [
    ...BRIDGES.flatMap(([kind, x, z, along]): Crossing[] => {
        const near = along === 'x' ? tile(1, x - 1, z) : tile(1, x, z - 1);
        const far = along === 'x' ? tile(1, x + 3, z) : tile(1, x, z + 3);
        const bridge = { loc: `bridgecollapsed${kind}`, on: [x, z], does: 'Cross' } as const;
        return [
            { ...bridge, from: near, to: far },
            { ...bridge, from: far, to: near },
        ];
    }),
    { loc: DOWN, on: [2112, 4729], does: 'Descend', from: tile(1, 2113, 4729), to: tile(0, 2305, 9915) },
    { loc: DOWN, on: [2150, 4545], does: 'Descend', from: tile(1, 2150, 4546), to: tile(0, 2336, 9794) },
    { loc: UP, on: [2304, 9915], does: 'Ascend', from: tile(0, 2305, 9915), to: tile(1, 2113, 4729) },
    { loc: UP, on: [2336, 9793], does: 'Ascend', from: tile(0, 2336, 9794), to: tile(1, 2150, 4546) },
];

export const inCavern = (t: Tile): boolean =>
    t.level === 1
        ? t.x >= 2100 && t.x <= 2176 && t.z >= 4540 && t.z <= 4735
        : t.level === 0 && t.x >= 2288 && t.x <= 2375 && t.z >= 9790 && t.z <= 9925;

const keyOf = (t: Tile) => `${t.level},${t.x},${t.z}`;
const STEPS = [-1, 0, 1].flatMap(dx => [-1, 0, 1].filter(dz => dx || dz).map(dz => [dx, dz] as const));

const floods = new Map<string, ReadonlyMap<string, number>>();
/** Tiles that can be walked to from `from` with no crossing, each with the length of the way. */
function reach(from: Tile): ReadonlyMap<string, number> {
    const known = floods.get(keyOf(from));
    if (known) return known;
    const steps = new Map([[keyOf(from), 0]]);
    const open = [from];
    for (const t of open) {
        for (const [dx, dz] of STEPS) {
            const next = tile(t.level, t.x + dx, t.z + dz);
            if (steps.has(keyOf(next)) || !inCavern(next)) continue;
            if (!collisionPaths.walkable(next.level, next.x, next.z)) continue;
            if (!collisionPaths.canStep(t.level, t.x, t.z, dx, dz)) continue;
            steps.set(keyOf(next), steps.get(keyOf(t))! + 1);
            open.push(next);
        }
    }
    floods.set(keyOf(from), steps);
    return steps;
}

/** Whether one can be walked to from the other, both in the cavern, with no bridge or tunnel between. */
export const sameGround = (a: Tile, b: Tile): boolean => a.level === b.level && reach(a).has(keyOf(b));

/** Ticks a crossing takes, and what one slip in twenty costs on the average: the way back up from the floor. */
const CROSSING_TICKS = 6;
const SLIP_TICKS = 10;

/** The way from `from` to `to`: the crossings in order, none when it is a plain walk; undefined when there is none. */
export function cavernWay(from: Tile, to: Tile): { ticks: number; over: Crossing[] } | undefined {
    const open = [{ ticks: 0, at: from, over: [] as Crossing[] }];
    const settled = new Set<string>();
    let best: { ticks: number; over: Crossing[] } | undefined;
    while (open.length) {
        open.sort((a, b) => b.ticks - a.ticks);
        const { ticks, at, over } = open.pop()!;
        if (best && ticks >= best.ticks) break;
        if (settled.has(keyOf(at))) continue;
        settled.add(keyOf(at));
        const steps = reach(at);
        const last = steps.get(keyOf(to));
        if (last !== undefined && (!best || ticks + last / 2 < best.ticks)) best = { ticks: ticks + last / 2, over };
        for (const c of CROSSINGS) {
            const walk = steps.get(keyOf(c.from));
            if (walk === undefined) continue;
            const cost = CROSSING_TICKS + (c.does === 'Cross' ? SLIP_TICKS : 0);
            open.push({ ticks: ticks + walk / 2 + cost, at: c.to, over: [...over, c] });
        }
    }
    return best;
}
