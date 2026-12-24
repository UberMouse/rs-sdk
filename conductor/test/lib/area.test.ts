import { describe, expect, test } from 'bun:test';
import { collisionPaths, type Pathfinder } from '../../actions/paths';
import { walkBudgetTicks } from '../../actions/walk';
import { z } from 'zod/v4';
import { type Area, returnToAreaStep, sameSideOfDoor, WALK_TO_AREA_SILENT_TICKS } from '../../lib/area';
import { defineTask, type Step } from '../../lib/task';
import { TICK_MS } from '../../lib/util';
import { stuckWindowMs } from '../../lib/stuck-window';
import { runDef, runTask } from '../engine/harness';
import { door, fakePaths } from '../paths';
import { walking } from '../react';
import type { Simulation } from '../simulate';
import { world } from '../world';

const START = { x: 3200, z: 3200 };
/** Ends the run once the bot is inside the area (returnToAreaStep no longer applies). */
const there: Step = { name: 'there', when: () => true, run: () => ({ done: 'in the area' }) };
const walkLogs = (r: Simulation) =>
    r.events.flatMap(e => (e.type === 'log' && String(e.msg).startsWith('walk to area') ? [e.msg] : []));
/** A watchdog well out of the way: these walks can stand still longer than the default allows. */
const PATIENT = 3600_000;

describe('walkToArea: walks that run out of ticks', () => {
    test('a far area takes several walks: each that ran out of ticks nearer the area is not a failure', async () => {
        // 1500 tiles east, running 2 a tick: each walk's 200 ticks cover 400 tiles, so three run out
        // (the old count's limit) and the fourth arrives.
        const area: Area = { x: START.x + 1500, z: START.z, radius: 5 };
        const r = await runTask([returnToAreaStep(() => area), there], world().player({ at: START }).series(1), {
            react: walking(),
            stuckAfterMs: PATIENT,
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('there: in the area');
        expect(r.result.stepRuns['return-to-area']).toBe(4);
        expect(walkLogs(r)).toEqual(
            [3600, 4000, 4400].map(
                x =>
                    `walk to area (${area.x},${area.z}) not there yet: Walk to (4700, 3200) ran out of its 200 ticks at (${x}, 3200)`,
            ),
        );
    });

    test('three walks that run out of ticks where they started fail the run with the last walk message', async () => {
        // A door between the bot and the area that never opens, and a bot that cannot move.
        const shut = door(START.x, START.z + 5);
        const area: Area = { x: START.x, z: START.z + 15, radius: 2 };
        const paths = fakePaths(
            () => ({
                success: true,
                reachedDestination: true,
                waypoints: [
                    { ...shut, level: 0 },
                    { x: area.x, z: area.z, level: 0 },
                ],
            }),
            [shut],
        );
        const w = world()
            .player({ at: START })
            .loc('Door', shut.x, shut.z, { options: ['Open'] });
        const r = await runTask([returnToAreaStep(() => area), there], w.series(1), {
            pathfinder: paths,
            react: walking(undefined, () => true),
            stuckAfterMs: PATIENT,
        });
        const budget = walkBudgetTicks(15);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            `return-to-area: can't walk to area (Walk to (3200, 3215) ran out of its ${budget} ticks at (3200, 3200))`,
        );
        expect(r.result.stepRuns['return-to-area']).toBe(3);
        expect(r.result.durationMs).toBe(3 * budget * TICK_MS);
    });
});

describe('an area with a level', () => {
    const upstairs = world().player({ at: { ...START, level: 1 } });
    const noRoute = fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' }));

    test('a bot on another floor is away from the area even standing at its x, z', async () => {
        const area: Area = { x: START.x, z: START.z, radius: 5, level: 0 };
        const r = await runTask([returnToAreaStep(() => area), there], upstairs.series(1), {
            pathfinder: noRoute,
            react: walking(),
        });
        expect(r.result.stepRuns['return-to-area']).toBeGreaterThan(0);
    }, 60_000);

    test('an area with no level is on whatever floor the bot is on', async () => {
        const area: Area = { x: START.x, z: START.z, radius: 5 };
        const r = await runTask([returnToAreaStep(() => area), there], upstairs.series(1), { pathfinder: noRoute });
        expect(r.result.reason).toBe('there: in the area');
        expect(r.result.stepRuns['return-to-area']).toBeUndefined();
    });

    test('on the right floor and inside, nothing is walked', async () => {
        const area: Area = { x: START.x, z: START.z, radius: 5, level: 1 };
        const r = await runTask([returnToAreaStep(() => area), there], upstairs.series(1), { pathfinder: noRoute });
        expect(r.result.stepRuns['return-to-area']).toBeUndefined();
    });
});

describe('walkToArea: the stuck window', () => {
    const area: Area = { x: START.x + 20, z: START.z, radius: 5 };
    const run = (window: { silent?: number[] }) =>
        runDef(
            defineTask({
                name: 'walker',
                description: 'area walk window test',
                params: z.object({}),
                steps: [returnToAreaStep(() => area), there],
                ...window,
            }),
            world().player({ at: START }).series(1),
            { react: walking() },
        );

    test('a task whose silent does not cover the walk errors on it, naming the task', async () => {
        const r = await run({ silent: [1] });
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toContain(
            `task "walker": its stuck window (${stuckWindowMs(1)} ms) does not cover the area walk (WALK_TO_AREA_SILENT_TICKS) (${WALK_TO_AREA_SILENT_TICKS} ticks); list it in silent`,
        );
        expect(r.sends).toEqual([]);
    });

    test('a task that lists it walks', async () => {
        const r = await run({ silent: [WALK_TO_AREA_SILENT_TICKS] });
        expect(r.result.reason).toBe('there: in the area');
    });

    test('a task without silent is not checked', async () => {
        const r = await run({});
        expect(r.result.reason).toBe('there: in the area');
    });
});

type XZ = readonly [x: number, z: number];
const spot = ([x, tz]: XZ) => ({ x, z: tz });
/** Which of `tiles` are on the stand's side of the door. */
const sides = (doorAt: XZ, stand: XZ, tiles: XZ[], paths: Pathfinder) =>
    tiles.map(t => sameSideOfDoor(spot(doorAt), spot(stand), spot(t), paths));

/** A room x 10-12, z 10-12 whose one way out is the door on the west edge of (10,10); `gap` opens its north wall too. */
const inRoom = ([x, tz]: XZ) => x >= 10 && x <= 12 && tz >= 10 && tz <= 12;
const roomPaths = (gap = false) =>
    fakePaths(
        () => ({ success: false, waypoints: [] }) as never,
        [door(10, 10)],
        () => false,
        (x, tz, dx, dz) => {
            const doorway = tz === 10 && dz === 0 && Math.min(x, x + dx) === 9;
            const hole = gap && x === 11 && dx === 0 && Math.max(tz, tz + dz) === 13;
            return inRoom([x, tz]) !== inRoom([x + dx, tz + dz]) && !doorway && !hole;
        },
    );

describe('sameSideOfDoor', () => {
    const DOOR: XZ = [10, 10];
    // The door's own tile lies inside its edge; the last is east of the door too, but behind the room.
    const TILES: XZ[] = [DOOR, [12, 12], [9, 10], [14, 11]];

    test('each side holds its own tiles, the door tile on the side its edge leaves it', () => {
        expect(sides(DOOR, [11, 10], TILES, roomPaths())).toEqual([true, true, false, false]);
        expect(sides(DOOR, [9, 10], TILES, roomPaths())).toEqual([false, false, true, true]);
    });

    test('a way round the door makes both sides one', () => {
        expect(sides(DOOR, [11, 10], TILES, roomPaths(true))).toEqual([true, true, true, true]);
    });

    test('no straight door at the tile is an error', () => {
        expect(() => sides([1, 1], DOOR, [DOOR], roomPaths())).toThrow('no straight door at 1,1 on level 0');
    });

    test("Velrak's cell and Golrie's room, on the game's own map", () => {
        const cell: XZ[] = [
            [2928, 9686],
            [2934, 9689],
            [2931, 9690],
            [2931, 9681],
        ];
        expect(sides([2931, 9690], [2931, 9689], cell, collisionPaths)).toEqual([true, true, false, false]);
        const golrie: XZ[] = [
            [2515, 9576],
            [2514, 9581],
            [2515, 9575],
            [2533, 9556],
        ];
        expect(sides([2515, 9575], [2515, 9577], golrie, collisionPaths)).toEqual([true, true, false, false]);
    });
});
