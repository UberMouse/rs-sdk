import { describe, expect, test } from 'bun:test';
import {
    ClientRoutes,
    comesOut,
    patrolCycle,
    PatrolTracker,
    planRun,
    SentSteps,
    type Tile,
    tileKey,
    usualDelay,
    watched,
    within,
} from '../../lib/patrol';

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

    test('the tile a guard steps to next is one to keep off: a player there holds it up', () => {
        const round = patrolCycle(
            [
                { x: 0, z: 0 },
                { x: 3, z: 0 },
                { x: 3, z: 3 },
            ],
            open,
        );
        const corner = round.findIndex(p => p.x === 3 && p.z === 0);
        const t = new PatrolTracker(new Map([[1, round]]));
        t.observe(10, [{ id: 1, x: 3, z: 0 }]);
        // On the corner it still looks east, and it goes north.
        expect(watched(round[corner]!)).not.toContainEqual({ x: 3, z: 1 });
        expect(t.danger(0).has(tileKey(3, 1))).toBeTrue();
    });
});

const corridor = (t: Tile) => [t.x - 1, t.x + 1].filter(x => x >= 0 && x <= 6).map(x => ({ x, z: 0 }));

const search = (danger: (ahead: number) => Set<number>, speed = 2) =>
    planRun({
        from: { x: 0, z: 0 },
        goal: t => t.x === 6,
        routes: new ClientRoutes(corridor),
        speed,
        danger,
        horizon: 20,
    });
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

// Tile 2 is watched on tick 2 alone: run on time the bot has left it, a tick late it is caught there.
const flash = (ahead: number) => (ahead === 2 ? new Set([tileKey(2, 0)]) : new Set<number>());

const lateRun = (late?: { now: number; most: number }) =>
    planRun({
        from: { x: 0, z: 0 },
        goal: t => t.x === 6,
        routes: new ClientRoutes(corridor),
        speed: 2,
        danger: flash,
        horizon: 20,
        ...(late && { late }),
    });

describe('planRun with steps that may count late', () => {
    test('on time it runs through; with a tick to spare it keeps off a tile watched the tick after', () => {
        expect(lateRun()).toEqual({ next: { x: 2, z: 0 }, ticks: 3 });
        const safe = lateRun({ now: 1, most: 1 })!;
        expect(safe.next).not.toEqual({ x: 2, z: 0 });
        expect(safe.ticks).toBe(4);
    });

    test('a search past its `looks` is given up', () => {
        const q = { from: { x: 0, z: 0 }, goal: (t: Tile) => t.x === 6, routes: new ClientRoutes(corridor), speed: 2 };
        const free = { ...q, danger: () => new Set<number>(), horizon: 20 };
        expect(planRun({ ...free, looks: 5 })).toBeNull();
        expect(planRun({ ...free, looks: 50 })!.ticks).toBe(3);
    });

    test('with a step underway the next one queues, so the first needs no spare tick', () => {
        expect(lateRun({ now: 0, most: 1 })!.next).toEqual({ x: 2, z: 0 });
    });
});

const at = (x: number) => ({ x, z: 0 });

describe('SentSteps', () => {
    test('on time each step is walked by the next tick', () => {
        const s = new SentSteps(at(0), 10);
        s.send(10, at(2));
        expect([s.end, s.behind]).toEqual([at(2), 1]);
        expect(s.see(11, at(2))).toEqual({ ran: true, took: 1 });
        expect(s.behind).toBe(0);
    });

    test('after a late step the bot stays one behind the steps sent, until it stands', () => {
        const s = new SentSteps(at(0), 10);
        s.send(10, at(2));
        expect(s.see(11, at(0))).toEqual({ ran: true });
        s.send(11, at(4));
        expect([s.way, s.behind]).toEqual([[at(0), at(2), at(4)], 2]);
        expect(s.see(12, at(2))).toEqual({ ran: true, took: 2 });
        expect([s.end, s.behind]).toEqual([at(4), 1]);
        s.see(13, at(4));
        expect(s.behind).toBe(0);
    });

    test('further than it can run is a teleport; a step never walked is given up', () => {
        const s = new SentSteps(at(0), 10);
        expect(s.see(11, at(5)).ran).toBeFalse();
        s.send(11, at(7));
        s.see(15, at(5));
        expect(s.behind).toBe(1);
        s.see(16, at(5));
        expect(s.behind).toBe(0);
    });

    test('a step underway back to its own tile is not walked yet', () => {
        const s = new SentSteps(at(0), 10);
        s.send(10, at(2));
        s.send(11, at(0));
        expect(s.see(12, at(0))).toEqual({ ran: true });
        expect(s.behind).toBe(2);
    });
});

const none = () => new Set<number>();

test('comesOut: a click that turns back to a bend already passed is refused', () => {
    // Open ground: the client goes west and east before it goes diagonally.
    const floor = new ClientRoutes(t =>
        [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
            [-1, -1],
            [1, -1],
            [-1, 1],
            [1, 1],
        ].map(([dx, dz]) => ({ x: t.x + dx!, z: t.z + dz! })),
    );
    const q = { routes: floor, speed: 2 };
    const on = [
        { x: 0, z: 0 },
        { x: 2, z: 0 },
    ];
    expect(comesOut(on, { x: 4, z: 0 }, q, none)).toBeTrue();
    // Seen on (0, 0) its way to (3, 2) turns before (2, 0) does: from there it does not come out in one tick.
    // Seen on (0, 0), its way to (3, 2) turns at (1, 0), behind the bot by then.

    expect(comesOut(on, { x: 3, z: 2 }, q, none)).toBeFalse();
});

test('usualDelay: the slowest delay that is not a rarity', () => {
    expect(usualDelay([0, 0, 0, 0])).toBe(1);
    expect(usualDelay([0, 200, 1, 0])).toBe(1);
    expect(usualDelay([0, 5, 1, 0])).toBe(2);
    expect(usualDelay([0, 1314, 765, 12])).toBe(2);
    expect(usualDelay([0, 0, 0, 9])).toBe(3);
});
