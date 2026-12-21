import { describe, expect, test } from 'bun:test';
import { patrolCycle, PatrolTracker, planRun, type Tile, tileKey, watched, within } from '../../lib/patrol';

const open = () => true;
const blockedDiagonal = (_x: number, _z: number, dx: number, dz: number) => !(dx && dz);
const loop = patrolCycle(
    [
        { x: 0, z: 0 },
        { x: 3, z: 0 },
    ],
    open,
);

describe('patrolCycle', () => {
    test('walks one tile a tick round the points, looking at the point it walks to', () => {
        expect(loop.map(p => [p.x, p.z, p.dx, p.atPoint])).toEqual([
            [2, 0, -1, false],
            [1, 0, -1, false],
            [0, 0, -1, true],
            [1, 0, 1, false],
            [2, 0, 1, false],
            [3, 0, 1, true],
        ]);
    });

    test('steps east or north when the diagonal is blocked, and looks along the longer axis', () => {
        const l = patrolCycle(
            [
                { x: 0, z: 0 },
                { x: 1, z: 3 },
            ],
            blockedDiagonal,
        );
        expect([l[4]!.x, l[4]!.z, l[4]!.dx, l[4]!.dz]).toEqual([1, 0, 0, 1]);
    });

    test('throws when the patrol cannot be walked at all', () => {
        expect(() =>
            patrolCycle(
                [
                    { x: 0, z: 0 },
                    { x: 1, z: 0 },
                ],
                () => false,
            ),
        ).toThrow('patrol blocked');
    });
});

test('watched: own tile and one ahead, and two ahead only between points', () => {
    expect(watched({ x: 5, z: 5, dx: 0, dz: 1, atPoint: false })).toHaveLength(3);
    expect(watched({ x: 5, z: 5, dx: 0, dz: 1, atPoint: true })).toEqual([
        { x: 5, z: 5 },
        { x: 5, z: 6 },
    ]);
});

const tracker = () => new PatrolTracker(new Map([[1, loop]]));

describe('PatrolTracker', () => {
    test('a tile seen on two phases is dangerous for both until another sighting settles it', () => {
        const t = tracker();
        t.observe(10, [{ id: 1, x: 1, z: 0 }]);
        expect(t.danger(1).has(tileKey(0, 0))).toBeTrue();
        expect(t.danger(1).has(tileKey(2, 0))).toBeTrue();
        t.observe(11, [{ id: 1, x: 2, z: 0 }]);
        expect(t.danger(1).has(tileKey(0, 0))).toBeFalse();
        expect(t.danger(1).has(tileKey(3, 0))).toBeTrue();
    });

    test('a guard out of view keeps walking its loop; one never seen is not counted', () => {
        const t = tracker();
        expect(t.known).toBe(0);
        t.observe(10, [{ id: 1, x: 3, z: 0 }]);
        t.observe(12, []);
        expect(t.danger(0).has(tileKey(1, 0))).toBeTrue();
    });

    test('a sighting off the loop drops what was assumed of the guard', () => {
        const t = tracker();
        t.observe(10, [{ id: 1, x: 3, z: 0 }]);
        t.observe(11, [{ id: 1, x: 9, z: 9 }]);
        expect(t.known).toBe(0);
    });
});

const corridor = (t: Tile) => [t.x - 1, t.x + 1].filter(x => x >= 0 && x <= 6).map(x => ({ x, z: 0 }));

const search = (danger: (ahead: number) => Set<number>, speed = 2) =>
    planRun({ from: { x: 0, z: 0 }, goal: t => t.x === 6, steps: corridor, speed, danger, horizon: 20 });
const watchedUntil = (ahead: number) => (ahead < 3 ? new Set([tileKey(1, 0), tileKey(2, 0)]) : new Set<number>());
const wall = () => new Set([tileKey(3, 0), tileKey(4, 0)]);

describe('planRun', () => {
    test('runs two tiles a tick to the goal', () => {
        expect(search(() => new Set())).toEqual({ next: { x: 2, z: 0 }, ticks: 3 });
    });

    test('waits while the way is watched', () => {
        expect(search(watchedUntil)!.next).toEqual({ x: 0, z: 0 });
    });

    test('with no way to the goal it stays unseen; with every tile watched it gives nothing', () => {
        expect(search(wall, 2)!.ticks).toBeNull();
        expect(search(() => new Set([0, 1, 2].map(x => tileKey(x, 0))))).toBeNull();
    });
});

test('within lists the tiles a tick can reach, the start first', () => {
    expect(within({ x: 3, z: 0 }, 1, corridor).map(t => t.x)).toEqual([3, 2, 4]);
});
