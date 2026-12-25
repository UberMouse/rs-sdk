import { describe, expect, test } from 'bun:test';
import { collisionPaths, unindexedDoors } from '../../actions/paths';
import { isWalkerDoor } from '../../lib/walker-doors';
import type { Gate, Roll } from '../../../wiki/world/types';

// The real collision data (a half-second to index). sdk/collision-data.json lists the diagonal (shape 9) doors since
// the rev 291 refresh; the SDK masks each open on its own tile and blocks the tile it swings onto.
describe('collisionPaths: diagonal doors', () => {
    const door = collisionPaths.doorAt(0, 3107, 3162)!;

    test("a route into the Wizards' Tower stairs room exists and passes its door", () => {
        const from = { x: 3107, z: 3164, level: 0 };
        const r = collisionPaths.findPath(from, { x: 3105, z: 3162 }, []);
        expect(r.success).toBe(true);
        expect(r.reachedDestination).toBe(true);
        expect(collisionPaths.doorsAlong(r.waypoints)).toContainEqual(door);
    });

    test('a door the walk gave up on shuts the room again for that query only', () => {
        const from = { x: 3107, z: 3164, level: 0 };
        const shut = collisionPaths.findPath(from, { x: 3105, z: 3162 }, [door]);
        expect(shut.reachedDestination).toBeFalsy();
        const open = collisionPaths.findPath(from, { x: 3105, z: 3162 }, []);
        expect(open.reachedDestination).toBe(true);
    });
});

// The real collision data, Varrock lumber yard: a NPC on (3307, 3507), straight north of the bot.
const FROM = { x: 3307, z: 3506, level: 0 };
const TO = { x: 3309, z: 3509 };
const CRATE = { x: 3307, z: 3507 };

/** Every tile a route's legs pass, stepping diagonally first as the engine's walk does. */
function tilesOf(from: { x: number; z: number }, wps: { x: number; z: number }[]) {
    const out: string[] = [];
    let at = from;
    for (const wp of wps) {
        while (at.x !== wp.x || at.z !== wp.z) {
            at = { x: at.x + Math.sign(wp.x - at.x), z: at.z + Math.sign(wp.z - at.z) };
            out.push(`${at.x},${at.z}`);
        }
    }
    return out;
}

describe('collisionPaths.findPath: occupied tiles', () => {
    test('a route avoids an occupied tile, and the tile is open again afterwards', () => {
        const plain = collisionPaths.findPath(FROM, TO, []);
        expect(plain.reachedDestination).toBe(true);
        expect(tilesOf(FROM, plain.waypoints)).toContain('3307,3507');
        const round = collisionPaths.findPath(FROM, TO, [], [CRATE]);
        expect(round.reachedDestination).toBe(true);
        expect(tilesOf(FROM, round.waypoints)).not.toContain('3307,3507');
        expect(collisionPaths.walkable(0, CRATE.x, CRATE.z)).toBe(true);
    });

    test('the start and destination tiles are never walled', () => {
        const r = collisionPaths.findPath(FROM, TO, [], [FROM, TO]);
        expect(r.reachedDestination).toBe(true);
    });
});

describe('collisionPaths.findPath: the map is left as found', () => {
    test('a wall tile and a tile in an unallocated zone are not changed by an occupied query', () => {
        const wall = { x: 3305, z: 3493 };
        const far = { x: 3000, z: 2000 };
        const before = [wall, far].map(t => collisionPaths.walkable(0, t.x, t.z));
        collisionPaths.findPath(FROM, TO, [], [wall, far, CRATE, CRATE]);
        expect([wall, far].map(t => collisionPaths.walkable(0, t.x, t.z))).toEqual(before);
        expect(collisionPaths.walkable(0, CRATE.x, CRATE.z)).toBe(true);
    });
});

// McGrubor's Wood south gate (2649..2650, 3469) is locked from both sides (areas/area_seers/scripts/mcgrubors_wood.rs2:1-8),
// so sdk/pathfinding.ts ONE_WAY_DOORS keeps its wall and no route crosses it. The wood is entered by the Loose Railing
// (2662,3500), a crossing the walker makes, not by this gate.
const at = (x: number, z: number) => ({ x, z, level: 0 });
const through = (waypoints: readonly { x: number; z: number }[]) =>
    waypoints.some(w => (w.x === 2649 || w.x === 2650) && w.z === 3469);

describe("McGrubor's Wood south gate", () => {
    test('no route from the south side to the vines passes the gate', () => {
        const r = collisionPaths.findPath(at(2650, 3465), { x: 2630, z: 3495 }, []);
        expect(r.reachedDestination).not.toBe(true);
        expect(through(r.waypoints)).toBe(false);
    });
});

// The Troll Stronghold prison door (2848, 10107, level 1) is missing from sdk/collision-data.json's door list, so its wall
// stayed in the collision: a walk from the stairs side to the stairs down to the cells found "no waypoints" (slayer-chaeldar
// and eadgars-ruse stuck at (2847, 10107)). unindexedDoors() masks it open and knows it as a door, so the walk opens it.
const upstairs = (x: number, z: number) => ({ x, z, level: 1 });

const key = (d: { level: number; x: number; z: number }) => `${d.level},${d.x},${d.z}`;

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

describe('the Troll Stronghold prison door', () => {
    test('a route from the generals side to the stairs to the cells runs through it, in both directions', () => {
        for (const [from, to] of [
            [upstairs(2847, 10107), { x: 2852, z: 10109 }],
            [upstairs(2851, 10109), { x: 2846, z: 10107 }],
        ] as const) {
            const r = collisionPaths.findPath(from, to, []);
            expect(r.reachedDestination).toBe(true);
            expect(collisionPaths.doorsAlong(r.waypoints).some(d => d.x === 2848 && d.z === 10107)).toBe(true);
        }
    });
});

describe('the derived unindexed doors', () => {
    test('a door the walker makes by another op (a jump, an item on it, a roll, a diagonal) is not masked open', () => {
        const keys = unindexedDoors().map(key);
        // Climb-over crumbly wall, Touch fire wall, pick-lock railings: moves or refusals, so their wall stays.
        for (const k of ['0,2536,3552', '0,2788,9325', '0,2380,9619']) expect(keys).not.toContain(k);
        expect(collisionPaths.doorAt(0, 2536, 3552)).toBeUndefined();
    });
});

describe('isWalkerDoor over hand-built gate rows', () => {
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
});
