import { describe, expect, test } from 'bun:test';
import { collisionPaths } from '../../actions/paths';

// The real collision data (a half-second to index). sdk/collision-data.json lists the diagonal (shape 9) doors since
// the rev 291 refresh; the SDK masks each open on its own tile and blocks the tile it swings onto.
describe('collisionPaths: diagonal doors', () => {
    const door = collisionPaths.doorAt(0, 3107, 3162)!;
    const castle = [collisionPaths.doorAt(0, 3279, 3939), collisionPaths.doorAt(0, 3282, 3934)];

    test("the Wizards' Tower and Rogues' Castle doors are known by their tiles", () => {
        expect(door).toMatchObject({ level: 0, x: 3107, z: 3162, shape: 9 });
        for (const d of castle) expect(d).toMatchObject({ shape: 9 });
    });

    test("a route into the Wizards' Tower stairs room exists and passes its door", () => {
        const from = { x: 3107, z: 3164, level: 0 };
        const r = collisionPaths.findPath(from, { x: 3105, z: 3162 }, []);
        expect(r.success).toBe(true);
        expect(r.reachedDestination).toBe(true);
        expect(collisionPaths.doorsAlong(r.waypoints)).toContainEqual(door);
    });

    test("a route into the Rogues' Castle stair room exists and passes one of its two diagonal doors", () => {
        const from = { x: 3284, z: 3931, level: 0 };
        const r = collisionPaths.findPath(from, { x: 3282, z: 3936 }, []);
        expect(r.reachedDestination).toBe(true);
        expect(collisionPaths.doorsAlong(r.waypoints).some(d => castle.some(c => c!.x === d.x && c!.z === d.z))).toBe(
            true,
        );
    });

    test('a door the walk gave up on shuts the room again for that query only', () => {
        const from = { x: 3107, z: 3164, level: 0 };
        const shut = collisionPaths.findPath(from, { x: 3105, z: 3162 }, [door]);
        expect(shut.reachedDestination).toBeFalsy();
        const open = collisionPaths.findPath(from, { x: 3105, z: 3162 }, []);
        expect(open.reachedDestination).toBe(true);
    });
});
