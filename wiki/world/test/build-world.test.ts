// The order of features and what a site's or spawn cluster's reach is taken from (build-world.ts).
import { describe, expect, test } from 'bun:test';
import { addReach, byWritten, useSets } from '../build-world';
import { besideCluster, grownBox, type Placed, type StepCollision } from '../place';
import type { Feature, NpcSpawn, Site, Tile } from '../types';
import { nearestReached } from '../unreached';

const tree = (x: number, z: number, config = 'tree'): Feature => ({
    source: 'loc',
    id: 1276,
    config,
    tile: { level: 0, x, z },
    shape: 10,
    rotation: 0,
    kind: 'tree',
    subtype: 'normal',
    name: 'Tree',
});

test('byWritten orders by kind, then x, z, level and config', () => {
    const fs = [tree(5, 1), tree(1, 9, 'oaktree'), { ...tree(1, 1), kind: 'rock' as const }, tree(1, 9)];
    expect(fs.sort(byWritten).map(f => `${f.kind} ${f.tile.x},${f.tile.z} ${f.config}`)).toEqual([
        'rock 1,1 tree',
        'tree 1,9 oaktree',
        'tree 1,9 tree',
        'tree 5,1 tree',
    ]);
});

const tile = (x: number, z: number, level = 0): Tile => ({ level, x, z });

const key = (t: Tile): string => `${t.level} ${t.x} ${t.z}`;

/** A fill that reaches exactly these tiles. */
const reachedOnly =
    (...ts: Tile[]) =>
    (t: Tile) =>
        ts.some(r => key(r) === key(t));

/** With no walls about, every tile of a cluster's bbox grown by one is beside it. */
const open = (c: Placed<NpcSpawn>): Tile[] => grownBox(c.bbox, c.centre.level);

/** Whether two tiles share an edge. */
const edge = (a: Tile, b: Tile): boolean => Math.abs(a.x - b.x) + Math.abs(a.z - b.z) === 1;

/** A wall between x 30 and 31: whether a move from `from` to column `x` crosses it westward. */
const across31 = (from: Tile, x: number): boolean => from.x === 31 && x === 30;

describe('reach on sites and npc spawn clusters', () => {
    /** A fill that reaches (0..9, 0..9) on level 0 with no requirement, (20, 0) with 40 Mining, nothing else. */
    const sets = new Map<string, string[][]>([[key(tile(20, 0)), [['skill:mining:40']]]]);
    for (let x = 0; x < 10; x++) for (let z = 0; z < 10; z++) sets.set(key(tile(x, z)), [[]]);
    const fake = {
        setsAt: (t: Tile) => sets.get(key(t)) ?? [],
        setsAny: (ts: readonly Tile[]) => {
            const all = ts.flatMap(t => sets.get(key(t)) ?? []);
            return all.some(s => !s.length) ? [[]] : all;
        },
        reached: (t: Tile) => sets.has(key(t)),
    };
    const site = (id: string, stand: Tile | null, rest: Partial<Placed<Site>> = {}): Placed<Site> => ({
        id,
        kind: id.slice(0, id.indexOf(':')) as Site['kind'],
        areaPath: ['town'],
        centre: stand ?? tile(30, 30),
        bbox: { x1: 0, z1: 0, x2: 0, z2: 0, level: 0 },
        stand,
        counts: {},
        features: [],
        f2p: false,
        multiway: false,
        wildernessLevel: 0,
        ...rest,
    });
    const cluster = (x1: number, x2: number): Placed<NpcSpawn> => ({
        config: 'goblin',
        areaPath: ['town'],
        centre: tile(Math.round((x1 + x2) / 2), 0),
        bbox: { x1, z1: 0, x2, z2: 0, level: 0 },
        count: 2,
        f2p: false,
        wander: 0,
        respawnTicks: 100,
        roam: { x1, z1: 0, x2, z2: 0, level: 0 },
    });

    test("a site's reach is its stand's sets; one with no stand, or a stand no set reaches, has none", () => {
        const { sites } = addReach(
            {
                sites: [
                    site('bank:town:0', tile(1, 1)),
                    site('rock:town:0', tile(20, 0)),
                    site('tree:town:0', tile(15, 15)),
                    site('furnace:town:0', null),
                ],
                npcSpawns: [],
            },
            fake,
            open,
        );
        expect(sites.map(s => [s.id, s.reach])).toEqual([
            ['bank:town:0', [[]]],
            ['rock:town:0', [['skill:mining:40']]],
            ['tree:town:0', []],
            ['furnace:town:0', []],
        ]);
    });

    test("a quest that locks a site's features joins every set; one free feature frees the site", () => {
        const features = ['doric_anvil', 'doric_anvil', 'anvil', 'viking_anvil'].map(config => ({ config }));
        const gates = [
            { config: 'doric_anvil', requires: ['quest:doric'], source: 'smithing.rs2:53' },
            { config: 'viking_anvil', requires: ['quest:viking'], source: 'smithing.rs2:66' },
        ];
        const { sites } = addReach(
            {
                sites: [
                    site('anvil:town:0', tile(1, 1), { features: [0, 1] }),
                    site('anvil:town:1', tile(20, 0), { features: [0, 2] }),
                    site('anvil:town:2', tile(20, 0), { features: [0, 3] }),
                    site('anvil:town:3', null, { features: [0] }),
                ],
                npcSpawns: [],
            },
            fake,
            open,
            { sets: useSets(features, gates) },
        );
        expect(sites.map(s => [s.id, s.reach])).toEqual([
            ['anvil:town:0', [['quest:doric']]],
            ['anvil:town:1', [['skill:mining:40']]],
            [
                'anvil:town:2',
                [
                    ['quest:doric', 'skill:mining:40'],
                    ['quest:viking', 'skill:mining:40'],
                ],
            ],
            ['anvil:town:3', []],
        ]);
        expect(() => useSets(features, [{ ...gates[0]!, config: 'gone_anvil' }])).toThrow(/gone_anvil/);
    });

    test("an npc cluster's reach is the cheapest over the tiles beside it, not its nearest tile's", () => {
        // Spawns at x 11-21: the tile beside x 11 (x 10) is not reached, but x 9 is not beside it either; x 20
        // is, with 40 Mining. A cluster at x 10-20 has x 9 beside it, reached free.
        const { npcSpawns } = addReach(
            { sites: [], npcSpawns: [cluster(11, 21), cluster(10, 20), cluster(40, 41)] },
            fake,
            open,
        );
        expect(npcSpawns.map(c => c.reach)).toEqual([[['skill:mining:40']], [[]], []]);
    });

    test('a cluster behind a wall keeps [] though the tile across the wall is reached', () => {
        // A goblin at (30, 5); (31, 5), east of it across a wall, is the one tile the walk gets to.
        const across = tile(31, 5);
        const only = {
            setsAt: () => [],
            setsAny: (ts: readonly Tile[]) => (ts.some(t => key(t) === key(across)) ? [[]] : []),
            reached: () => false,
        };
        // The engine's entity test: from a tile sharing an edge with the npc, but not through the wall.
        const walled: StepCollision = {
            walkable: () => true,
            land: () => true,
            reached: (from, npc) => edge(from, npc) && !across31(from, npc.x),
            canStep: (_l, x, z, dx, _dz) => !across31({ level: 0, x, z }, x + dx),
        };
        const box = { x1: 30, z1: 5, x2: 30, z2: 5, level: 0 };
        const goblin = { ...cluster(30, 30), centre: tile(30, 5), bbox: box, roam: box };
        const reachBeside = (collision: StepCollision) =>
            addReach({ sites: [], npcSpawns: [goblin] }, only, c => besideCluster(c, collision)).npcSpawns[0]!.reach;
        expect(besideCluster(goblin, walled)).not.toContainEqual(across);
        expect(reachBeside(walled)).toEqual([]);
        // With no wall, the same tile is beside the goblin: the entity test passes, or the step does.
        expect(reachBeside({ ...walled, reached: edge })).toEqual([[]]);
        expect(reachBeside({ ...walled, canStep: () => true })).toEqual([[]]);
    });

    test('lists the covered sites no set reaches, by area path then id, with the nearest reached tile', () => {
        const { unreached } = addReach(
            {
                sites: [
                    site('shop:town:10', tile(12, 5)),
                    site('shop:town:2', tile(11, 5), { areaPath: ['town', 'square'] }),
                    site('shop:town:1', tile(13, 5)),
                    site('npc:town:0', tile(15, 15)),
                    site('connector:town:0', null),
                    site('bank:town:0', null, { centre: tile(200, 200) }),
                ],
                npcSpawns: [],
            },
            fake,
            open,
        );
        expect(unreached).toEqual([
            { id: 'bank:town:0', kind: 'bank', areaPath: ['town'], at: tile(200, 200), stand: false, nearest: null },
            { id: 'shop:town:1', kind: 'shop', areaPath: ['town'], at: tile(13, 5), stand: true, nearest: tile(9, 5) },
            { id: 'shop:town:10', kind: 'shop', areaPath: ['town'], at: tile(12, 5), stand: true, nearest: tile(9, 5) },
            {
                id: 'shop:town:2',
                kind: 'shop',
                areaPath: ['town', 'square'],
                at: tile(11, 5),
                stand: true,
                nearest: tile(9, 5),
            },
        ]);
    });

    test('the nearest reached tile: the first ring that has one, then the straightest, then by x and z', () => {
        const reached = reachedOnly;
        expect(nearestReached(reached(tile(5, 5)), tile(5, 5))).toEqual(tile(5, 5));
        // Ring 2 holds (7, 7) and (7, 6); (7, 6) is the straighter. (3, 6) ties with it and has the lower x.
        expect(nearestReached(reached(tile(7, 7), tile(7, 6)), tile(5, 5))).toEqual(tile(7, 6));
        expect(nearestReached(reached(tile(7, 6), tile(3, 6)), tile(5, 5))).toEqual(tile(3, 6));
        // Another level, or the other plane (the underground at z >= 6400), is not looked at.
        expect(nearestReached(reached(tile(5, 6, 1)), tile(5, 5))).toBeNull();
        expect(nearestReached(reached(tile(5, 6400)), tile(5, 6399))).toBeNull();
        expect(nearestReached(reached(tile(5, 9)), tile(5, 5), 3)).toBeNull();
    });
});
