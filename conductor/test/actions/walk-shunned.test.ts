import { beforeEach, describe, expect, test } from 'bun:test';
import { OP_ALONE } from '../../actions/context';
import { collisionPaths, type Pathfinder } from '../../actions/paths';
import { walkTo } from '../../actions/walk';
import { forgetClicks } from '../../actions/walk/clicks';
import { TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import { BLACK_DRAGONS, entersShunned, inBox, shunnedEdges, type Tile } from '../../lib/shunned';
import { TAVERLEY_SPOTS } from '../../lib/slayer/spots';
import { chebyshev } from '../../lib/util';
import { walking } from '../react';
import { world } from '../world';

// The Hellhounds' room of the Taverley Dungeon on the real map: one way out to the east, one between the black dragons.

/** Inside the Dusty-key gate, where every walk in and out of the dungeon's back passes. */
const GATE = { x: 2922, z: 9803 };
const AMONG_DRAGONS = { x: 2836, z: 9822 };
const seen = (t: Tile) => inBox(BLACK_DRAGONS, 0, t);

/** The client's own way to a click. */
const clientWay = (click: Tile, at: Tile) => collisionPaths.findPath({ ...at, level: 0 }, click, []).waypoints;

/**
 * Walks from `from` to `to`, a client running each click its own way, and says every tile it stood on, the ticks and how often the
 * walk said it goes through shunned ground. The first `held` steps do not come off.
 */
async function walked(from: Tile, to: Tile, paths: Pathfinder = collisionPaths, held = 0) {
    const on: Tile[] = [];
    const states = [world().player({ at: from }).build()];
    let steps = 0;
    const step = (_: Tile, next: Tile) => {
        if (steps++ < held) return true;
        on.push(next);
        return false;
    };
    const driver = new TimelineDriver(states, {
        react: walking(undefined, step, (click, at) => clientWay(click, at).slice(0, -1)),
    });
    const ctx = { ...OP_ALONE, state: () => driver.state(), pathfinder: paths };
    const run = await interpret(walkTo(ctx, to.x, to.z, 1), { driver });
    const through = driver.commands.filter(c => c.type === 'log' && /no way round shunned ground/.test(c.msg)).length;
    return { run, on, ticks: driver.ticksElapsed, through };
}

const rooms = TAVERLEY_SPOTS.filter(s => s.key === 'hellhounds').map(s => s.area);
/** Every tile of the Hellhounds' two areas a bot can stand on and leave from. */
const tilesOf = ({ x, z, radius }: { x: number; z: number; radius: number }): Tile[] => {
    const out: Tile[] = [];
    for (let tx = x - radius; tx <= x + radius; tx++)
        for (let tz = z - radius; tz <= z + radius; tz++) {
            const t = { x: tx, z: tz };
            if (!collisionPaths.walkable(0, tx, tz)) continue;
            const end = clientWay(GATE, t).at(-1);
            if (end && chebyshev(end, GATE) === 0) out.push(t);
        }
    return out;
};

beforeEach(forgetClicks);

describe('walks round the black dragons', () => {
    test.each(rooms.map((area, i) => [i, area] as const))(
        'room %i: from every tile the walk out to the gate goes east, and so does the walk in',
        async (i, area) => {
            const tiles = tilesOf(area);
            expect(tiles).toHaveLength([384, 149][i]!);
            // Unguided, the walk out of the first room's south goes between the dragons.
            const west = tiles.filter(t => shunnedEdges(0, t, GATE, clientWay(GATE, t)).length > 0);
            expect(west).toHaveLength([96, 4][i]!);
            for (const t of tiles)
                for (const [from, to] of [
                    [t, GATE],
                    [GATE, t],
                ] as const) {
                    const { run, on, through } = await walked(from, to);
                    const what = `(${from.x},${from.z}) to (${to.x},${to.z})`;
                    expect(run, what).toMatchObject({ kind: 'returned', value: { ok: true } });
                    expect(on.filter(seen), what).toEqual([]);
                    expect(through, what).toBe(0);
                }
        },
        120_000,
    );

    test('one that stands among them already walks on the shortest way, and one that is to go there does', async () => {
        const out = await walked(AMONG_DRAGONS, GATE);
        expect(out.run).toMatchObject({ kind: 'returned', value: { ok: true } });
        const tiles = clientWay(GATE, AMONG_DRAGONS);
        expect(out.on.some(seen)).toBe(true);
        expect(shunnedEdges(0, AMONG_DRAGONS, GATE, tiles)).toEqual([]);
        const there = await walked({ x: 2859, z: 9845 }, AMONG_DRAGONS);
        expect(there.run).toMatchObject({ kind: 'returned', value: { ok: true } });
    });

    test('from their south side the way to the Hellhounds is the east one too', async () => {
        const { run, on } = await walked({ x: 2851, z: 9805 }, { x: 2859, z: 9845 });
        expect(run).toMatchObject({ kind: 'returned', value: { ok: true } });
        expect(on.filter(seen)).toEqual([]);
    });

    test('with the east way shut the walk goes through, and says so once', async () => {
        // A crowd across the east way.
        const crowd = Array.from({ length: 40 }, (_, i) => ({ x: 2850 + i, z: 9820 }));
        const shut: Pathfinder = {
            ...collisionPaths,
            findPath: (from, to, avoid, occupied = []) =>
                collisionPaths.findPath(from, to, avoid, [...occupied, ...crowd]),
        };
        const { run, on, through } = await walked({ x: 2855, z: 9835 }, GATE, shut);
        expect(run).toMatchObject({ kind: 'returned', value: { ok: true } });
        expect(on.some(seen)).toBe(true);
        expect(through).toBe(1);
        // Held up at the start it plans its route again: that is not said again.
        const again = await walked({ x: 2855, z: 9835 }, GATE, shut, 14);
        expect(again.run).toMatchObject({ kind: 'returned', value: { ok: true } });
        expect(again.through).toBe(1);
        // One that starts there has nothing to go round.
        expect((await walked(AMONG_DRAGONS, GATE, shut)).through).toBe(0);
    });
});

describe('entersShunned', () => {
    test('a route that crosses it or stops in it, from outside; none past it, or from inside', () => {
        const [west, east] = [
            { x: BLACK_DRAGONS.minX - 5, z: 9825 },
            { x: BLACK_DRAGONS.maxX + 5, z: 9825 },
        ];
        expect(entersShunned(0, west, [east])).toBe(true);
        expect(entersShunned(0, west, [AMONG_DRAGONS])).toBe(true);
        expect(entersShunned(1, west, [east])).toBe(false);
        expect(entersShunned(0, west, [{ x: west.x, z: 9900 }])).toBe(false);
        expect(entersShunned(0, AMONG_DRAGONS, [east])).toBe(false);
    });
});

describe('shunnedEdges', () => {
    const [west, east] = [
        { x: BLACK_DRAGONS.minX - 5, z: 9825 },
        { x: BLACK_DRAGONS.maxX + 5, z: 9825 },
    ];

    test('the edges of the ground a route crosses between two tiles outside it', () => {
        const edges = shunnedEdges(0, west, east, [east]);
        const [w, h] = [BLACK_DRAGONS.maxX - BLACK_DRAGONS.minX + 1, BLACK_DRAGONS.maxZ - BLACK_DRAGONS.minZ + 1];
        expect(new Set(edges.map(t => `${t.x},${t.z}`)).size).toBe(2 * w + 2 * h - 4);
        expect(edges).toHaveLength(2 * w + 2 * h - 4);
        expect(edges.every(seen)).toBe(true);
    });

    test('none for a route past it, on another floor, or with an end inside it', () => {
        const north = { x: west.x, z: BLACK_DRAGONS.maxZ + 3 };
        expect(shunnedEdges(0, north, { ...north, x: east.x }, [{ ...north, x: east.x }])).toEqual([]);
        expect(shunnedEdges(1, west, east, [east])).toEqual([]);
        expect(shunnedEdges(0, AMONG_DRAGONS, east, [east])).toEqual([]);
        expect(shunnedEdges(0, west, AMONG_DRAGONS, [AMONG_DRAGONS])).toEqual([]);
    });
});
