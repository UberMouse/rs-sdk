import { describe, expect, spyOn, test } from 'bun:test';
import { collisionPaths, deriveUnindexedDoors, unindexedDoors, unindexedSources } from '../../actions/paths';
import { WORLD } from '../../lib/world-index';
import { isWalkerDoor } from '../../lib/walker-doors';
import type { Gate, Roll } from '../../../wiki/world/types';
import { readConfigs } from '../../../wiki/world/sources/configs';
import collisionData from '../../../sdk/collision-data.json';

// The Troll Stronghold prison door (2848, 10107, level 1) is missing from sdk/collision-data.json's door list, so its wall
// stayed in the collision: a walk from the stairs side to the stairs down to the cells found "no waypoints" (slayer-chaeldar
// and eadgars-ruse stuck at (2847, 10107)). unindexedDoors() masks it open and knows it as a door, so the walk opens it.
const at = (x: number, z: number) => ({ x, z, level: 1 });

describe('the Troll Stronghold prison door', () => {
    test('is derived from the world index and known as a door', () => {
        expect(unindexedDoors().map(d => `${d.level},${d.x},${d.z}`)).toContain('1,2848,10107');
        expect(collisionPaths.doorAt(1, 2848, 10107)).toMatchObject({ level: 1, x: 2848, z: 10107 });
    });

    test('a route from the generals side to the stairs to the cells runs through it, in both directions', () => {
        for (const [from, to] of [
            [at(2847, 10107), { x: 2852, z: 10109 }],
            [at(2851, 10109), { x: 2846, z: 10107 }],
        ] as const) {
            const r = collisionPaths.findPath(from, to, []);
            expect(r.reachedDestination).toBe(true);
            expect(collisionPaths.doorsAlong(r.waypoints).some(d => d.x === 2848 && d.z === 10107)).toBe(true);
        }
    });

    test('a walk that gave up on the door (locked) routes no way through it', () => {
        const door = collisionPaths.doorAt(1, 2848, 10107)!;
        const r = collisionPaths.findPath(at(2847, 10107), { x: 2852, z: 10109 }, [door]);
        expect(r.reachedDestination).not.toBe(true);
    });
});

const key = (d: { level: number; x: number; z: number }) => `${d.level},${d.x},${d.z}`;

describe('the derived unindexed doors', () => {
    const listed = new Set((collisionData as { doors: number[][] }).doors.map(([l, x, z]) => `${l},${x},${z}`));
    const configs = readConfigs('loc');
    const opName = (loc: string, op: number) => configs.get(loc)?.[`op${op}`]?.[0];

    test('none is a door the SDK lists (one-way doors included), and none is doubled', () => {
        const keys = unindexedDoors().map(key);
        expect(keys.filter(k => listed.has(k))).toEqual([]);
        expect(new Set(keys).size).toBe(keys.length);
        // Draynor Manor's front door is one the SDK keeps walled on purpose, yet listed.
        expect(listed.has('0,3108,3353')).toBe(true);
        expect(keys).not.toContain('0,3108,3353');
    });

    test('the derived set is the one door known today (the Troll Stronghold prison door)', () => {
        expect(unindexedDoors().map(key)).toEqual(['1,2848,10107']);
    });

    test('it is every walker door of the world index the SDK list lacks', () => {
        const want = WORLD.gates.filter(g => isWalkerDoor(g, opName) && !listed.has(key(g.tile))).map(g => key(g.tile));
        expect(unindexedDoors().map(key).sort()).toEqual([...new Set(want)].sort());
    });

    test('a door the walker makes by another op (a jump, an item on it, a roll, a diagonal) is not masked open', () => {
        const keys = unindexedDoors().map(key);
        // Climb-over crumbly wall, Touch fire wall, pick-lock railings: moves or refusals, so their wall stays.
        for (const k of ['0,2536,3552', '0,2788,9325', '0,2380,9619']) expect(keys).not.toContain(k);
        expect(collisionPaths.doorAt(0, 2536, 3552)).toBeUndefined();
    });

    test('the Wizards Tower door (3109, 3166) is in the SDK list, so not derived', () => {
        expect(listed.has('0,3109,3166')).toBe(true);
        expect(unindexedDoors().map(key)).not.toContain('0,3109,3166');
        expect(collisionPaths.doorAt(0, 3109, 3166)).toBeDefined();
    });
});

const names: Record<string, string[]> = {
    plain_door: ['Open'],
    locked_door: ['Unlock'],
    lever: ['Pull'],
    lgstrengthtrialgater: ['Open'],
    baxtorian_door_2_waterfall_quest: ['Open'],
};
const opName = (loc: string, op: number) => names[loc]?.[op - 1];
const roll: Roll = { stat: 'agility', low: 1, high: 99, source: 'test:1', fail: { ticks: 1, damage: 0 } };
const gate = (over: Partial<Gate> = {}): Gate => ({
    trigger: 'oploc1,plain_door',
    kind: 'gate',
    loc: 'plain_door',
    tile: { level: 0, x: 3000, z: 3000 },
    shape: 0,
    angle: 1,
    requires: [],
    source: 'test',
    ...over,
});

describe('isWalkerDoor over hand-built gate rows', () => {
    test('a plain Open straight wall door is a walker door; an Unlock one too', () => {
        expect(isWalkerDoor(gate(), opName)).toBe(true);
        expect(isWalkerDoor(gate({ loc: 'locked_door' }), opName)).toBe(true);
    });

    test('each of these is not', () => {
        const no: Partial<Gate>[] = [
            { kind: 'quest-window' },
            { to: { level: 0, x: 3001, z: 3000 } },
            { roll },
            { shape: 9 },
            { trigger: 'oplocu,plain_door' },
            { trigger: 'oploc1,locked_door', loc: 'lever' },
            { requires: [['coins:100']] },
            { loc: 'lgstrengthtrialgater' },
            // A key door is crossed by using the key (a move), not by opening, when it asks to hold the key.
            {
                loc: 'baxtorian_door_2_waterfall_quest',
                tile: { level: 0, x: 2568, z: 9893 },
                requires: [['item:key:held']],
            },
        ];
        for (const over of no) expect(isWalkerDoor(gate(over), opName)).toBe(false);
    });

    test('deriveUnindexedDoors drops a listed tile, a repeat and a non-door', () => {
        const a = gate({ tile: { level: 1, x: 10, z: 20 } });
        const b = gate({ tile: { level: 0, x: 11, z: 20 } });
        const out = deriveUnindexedDoors(
            [a, a, b, gate({ shape: 9, tile: { level: 0, x: 12, z: 20 } })],
            new Set(['0,11,20']),
            opName,
        );
        expect(out).toEqual([{ level: 1, x: 10, z: 20, shape: 0, angle: 1, blockrange: true }]);
    });
});

describe('a failing index read', () => {
    test('gives [] with one warning and one read for any number of calls; a changed file is read again', () => {
        const real = unindexedSources.load;
        let reads = 0;
        let stamp = 'old';
        const warn = spyOn(console, 'warn').mockImplementation(() => {});
        try {
            // unindexedDoors() memoizes successes: read the fallback through a fresh module instance.
            const fresh = require('../../actions/paths?fresh=' + Math.random()) as typeof import('../../actions/paths');
            fresh.unindexedSources.load = () => {
                reads++;
                throw new Error('no index');
            };
            fresh.unindexedSources.stamp = () => stamp;
            for (let i = 0; i < 5; i++) expect(fresh.unindexedDoors()).toEqual([]);
            // A route asks for every tile it crosses.
            fresh.collisionPaths.findPath({ x: 3222, z: 3218, level: 0 }, { x: 3232, z: 3218 }, []);
            expect(reads).toBe(1);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(String(warn.mock.calls[0]![0])).toContain('[unindexed-doors]');
            expect(String(warn.mock.calls[0]![0])).toContain('no index');
            fresh.unindexedSources.load = real;
            expect(fresh.unindexedDoors()).toEqual([]);
            stamp = 'rebuilt';
            expect(fresh.unindexedDoors().map(key)).toContain('1,2848,10107');
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });
});
