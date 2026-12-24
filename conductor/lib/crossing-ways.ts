// Ways over ground that a plain walk cannot join: a flood of the tiles for each stretch, and the crossings (bridges, logs,
// gaps in a wood) between the stretches. Pure: the collision map, and what the caller says of the crossings.
import { collisionPaths } from '../actions/paths';
import type { Tile } from './connectors';

export interface Crossing {
    /** The loc's config name and tile, and the option that crosses it. */
    loc: string;
    on: readonly [x: number, z: number];
    does: string;
    from: Tile;
    to: Tile;
    /** What it costs on the average: its ticks, and those of its failures (their damage counted as ticks of food). */
    ticks: number;
}
export interface Way {
    ticks: number;
    over: Crossing[];
}
export interface Ground {
    /** Whether one can be walked to from the other with no crossing between. */
    same(a: Tile, b: Tile): boolean;
    /** The way from `from` to `to`: the crossings in order, none when it is a plain walk; undefined when there is none. `open`: the crossings the bot may use. */
    way(from: Tile, to: Tile, open?: (c: Crossing) => boolean): Way | undefined;
    /** The tiles of the plain walk from `from` to `to`, both included; undefined when a crossing lies between. */
    path(from: Tile, to: Tile): Tile[] | undefined;
}

const keyOf = (t: Tile) => `${t.level},${t.x},${t.z}`;
/** Straight steps before the slanted ones, as the client's own pathfinder prefers them. */
const STEPS = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
] as const;

interface Reached {
    tile: Tile;
    steps: number;
    before?: Reached;
}

/** The ground of `inside`'s tiles with `crossings`; a walk keeps off the tiles where `keepOff` holds (a trap underfoot). */
export function ground(
    inside: (t: Tile) => boolean,
    crossings: readonly Crossing[],
    keepOff: (t: Tile) => boolean = () => false,
): Ground {
    const floods = new Map<string, ReadonlyMap<string, Reached>>();
    /** Tiles that can be walked to from `from` with no crossing, each with the way there. */
    function reach(from: Tile): ReadonlyMap<string, Reached> {
        const known = floods.get(keyOf(from));
        if (known) return known;
        const first: Reached = { tile: from, steps: 0 };
        const all = new Map([[keyOf(from), first]]);
        const open = [first];
        for (const r of open) {
            const t = r.tile;
            for (const [dx, dz] of STEPS) {
                const next = { level: t.level, x: t.x + dx, z: t.z + dz };
                if (all.has(keyOf(next)) || !inside(next) || keepOff(next)) continue;
                if (!collisionPaths.walkable(next.level, next.x, next.z)) continue;
                if (!collisionPaths.canStep(t.level, t.x, t.z, dx, dz)) continue;
                const there: Reached = { tile: next, steps: r.steps + 1, before: r };
                all.set(keyOf(next), there);
                open.push(there);
            }
        }
        floods.set(keyOf(from), all);
        return all;
    }

    return {
        same: (a, b) => a.level === b.level && reach(a).has(keyOf(b)),
        path(from, to) {
            const tiles: Tile[] = [];
            for (let r = reach(from).get(keyOf(to)); r; r = r.before) tiles.push(r.tile);
            return tiles.length ? tiles.toReversed() : undefined;
        },
        way(from, to, usable = () => true) {
            const open = [{ ticks: 0, at: from, over: [] as Crossing[] }];
            const settled = new Set<string>();
            let best: Way | undefined;
            while (open.length) {
                open.sort((a, b) => b.ticks - a.ticks);
                const { ticks, at, over } = open.pop()!;
                if (best && ticks >= best.ticks) break;
                if (settled.has(keyOf(at))) continue;
                settled.add(keyOf(at));
                const reached = reach(at);
                const last = reached.get(keyOf(to));
                if (last && (!best || ticks + last.steps / 2 < best.ticks))
                    best = { ticks: ticks + last.steps / 2, over };
                for (const c of crossings) {
                    const walk = reached.get(keyOf(c.from));
                    if (walk && usable(c))
                        open.push({ ticks: ticks + walk.steps / 2 + c.ticks, at: c.to, over: [...over, c] });
                }
            }
            return best;
        },
    };
}
