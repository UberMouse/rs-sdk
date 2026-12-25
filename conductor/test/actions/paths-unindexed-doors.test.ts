import { test, expect, describe } from 'bun:test';
import { unindexedDoors, collisionPaths } from '../../actions/paths';
import { isWalkerDoor } from '../../lib/walker-doors';
import type { Gate } from '../../../wiki/world/types';

// The Troll Stronghold prison door (2848, 10107, level 1) is missing from sdk/collision-data.json's door list, so its wall
// stayed in the collision: a walk from the stairs side to the stairs down to the cells found "no waypoints" (slayer-chaeldar
// and eadgars-ruse stuck at (2847, 10107)). unindexedDoors() masks it open and knows it as a door, so the walk opens it.
const at = (x: number, z: number) => ({ x, z, level: 1 });

describe('the Troll Stronghold prison door', () => {
    test('is derived from the world index and known as a door', () => {
        expect(unindexedDoors().map(d => `${d.level},${d.x},${d.z}`)).toContain('1,2848,10107');
        expect(collisionPaths.doorAt(1, 2848, 10107)).toMatchObject({ level: 1, x: 2848, z: 10107 });
    });

    test('a walk that gave up on the door (locked) routes no way through it', () => {
        const door = collisionPaths.doorAt(1, 2848, 10107)!;
        const r = collisionPaths.findPath(at(2847, 10107), { x: 2852, z: 10109 }, [door]);
        expect(r.reachedDestination).not.toBe(true);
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
});
