import { describe, expect, test } from 'bun:test';
import { collisionPaths, UNINDEXED_DOORS } from '../../actions/paths';

// The Troll Stronghold prison door (2848, 10107, level 1) is missing from sdk/collision-data.json's door list, so its wall
// stayed in the collision: a walk from the stairs side to the stairs down to the cells found "no waypoints" (slayer-chaeldar
// and eadgars-ruse stuck at (2847, 10107)). UNINDEXED_DOORS masks it open and knows it as a door, so the walk opens it.
const at = (x: number, z: number) => ({ x, z, level: 1 });

describe('the Troll Stronghold prison door', () => {
    test('is listed and known as a door', () => {
        expect(UNINDEXED_DOORS.map(d => `${d.level},${d.x},${d.z}`)).toContain('1,2848,10107');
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
