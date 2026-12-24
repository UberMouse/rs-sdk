import { describe, expect, test } from 'bun:test';
import type { BotAction } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import { z } from 'zod/v4';
import { type At, AtSchema, walkToSpotSilentTicks, walkToSpotStep } from '../../lib/spot';
import { defineTask } from '../../lib/task';
import { stuckWindowMs } from '../../lib/stuck-window';
import interact from '../../tasks/interact';
import talk from '../../tasks/talk';
import { fakePaths, withoutInterim } from '../paths';
import { walking } from '../react';
import { simulate } from '../simulate';
import { world } from '../world';

const params = (at: object) => ({
    target: 'loc',
    name: '^Ladder$',
    option: '^Climb-up$',
    at: { x: 3416, z: 3487, level: 1, ...at },
});

describe('the shared `at`: met', () => {
    test('is an optional list of requirement tokens', () => {
        expect(AtSchema.parse({ x: 1, z: 2 }).met).toBeUndefined();
        expect(AtSchema.parse({ x: 1, z: 2, met: ['quest:priestperil>=4'] }).met).toEqual(['quest:priestperil>=4']);
        expect(AtSchema.safeParse({ x: 1, z: 2, met: 'quest:priestperil>=4' }).success).toBe(false);
    });

    // The Paterdomus temple's Large door opens from outside from Priest in Peril stage 4 (the world graph's gate row);
    // the bot cannot read the stage, so a walk to the floor above plans through it only when the plan says so.
    const OUTSIDE = world().player({ at: { x: 3400, z: 3489 } });

    test('without met the step does not plan through the stage-gated door', async () => {
        const r = await simulate(interact, { params: params({}), timeline: OUTSIDE.series(1), react: walking() });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/can't walk to .*No connector/);
        expect(r.sends).toEqual([]);
    });

    test('with met the walk is planned through the door, to the stairs', async () => {
        const r = await simulate(interact, {
            params: params({ met: ['quest:priestperil>=4'] }),
            timeline: OUTSIDE.series(1),
            react: walking(),
        });
        // The scripted world has no staircase in sight, so the climb fails; the walk to its stand tile was planned.
        expect(withoutInterim(r.sends)[0]).toBe('walk to (3417, 3486)');
        expect(r.result.reason).not.toMatch(/No connector/);
    });
});

const talkParams = (met?: string[]) => ({
    npc: '^Drezel$',
    at: { x: 3416, z: 3487, level: 1, ...(met ? { met } : {}) },
});

describe('the shared `at`: met on talk', () => {
    const OUTSIDE = world().player({ at: { x: 3400, z: 3489 } });
    test('without met the talk walk does not plan through the stage-gated door', async () => {
        const r = await simulate(talk, { params: talkParams(), timeline: OUTSIDE.series(1), react: walking() });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/can't walk to .*No connector/);
    });

    test('with met the talk walk is planned through the door', async () => {
        const r = await simulate(talk, {
            params: talkParams(['quest:priestperil>=4']),
            timeline: OUTSIDE.series(1),
            react: walking(),
        });
        expect(withoutInterim(r.sends)[0]).toBe('walk to (3417, 3486)');
        expect(r.result.reason).not.toMatch(/No connector/);
    });
});

describe('the shared `at`: an exact tile', () => {
    test('tolerance 0 is that exact tile; below 0 is refused', () => {
        expect(AtSchema.parse({ x: 1, z: 2, tolerance: 0 }).tolerance).toBe(0);
        expect(AtSchema.safeParse({ x: 1, z: 2, tolerance: -1 }).success).toBe(false);
    });

    // The Blue Moon Inn chest (3218, 3396) is used from (3219, 3396) only, a wall between that tile and the room
    // next door (3219, 3397): a tolerance of 1 would count the room as there.
    const chest = world().loc('Chest', 3218, 3396, { options: ['Open'] });
    const room = world().player({ at: { x: 3219, z: 3397 } });
    const exact = { target: 'loc', name: '^Chest$', option: '^Open$', at: { x: 3219, z: 3396, tolerance: 0 } };

    test('a bot one tile off is not there: the walk step runs', async () => {
        const r = await simulate(interact, {
            params: exact,
            timeline: room.series(1, () => chest.player({ at: { x: 3219, z: 3397 } })),
            react: walking(),
        });
        expect(r.steps[0]).toBe('walk');
        expect(r.sends[0]).toBe('walk to (3219, 3396)');
    });

    test('with tolerance 1 the same bot counts as there and interacts', async () => {
        const r = await simulate(interact, {
            params: { ...exact, at: { ...exact.at, tolerance: 1 } },
            timeline: room.series(1, () => chest.player({ at: { x: 3219, z: 3397 } })),
            react: walking(),
        });
        expect(r.steps[0]).toBe('interact');
    });
});

describe('walkToSpotStep: the stuck window', () => {
    const START = { x: 3200, z: 3200 };
    const run = (window: { silent?: number[] }) =>
        simulate(
            defineTask({
                name: 'walker',
                description: 'spot walk window test',
                params: z.object({ at: AtSchema.optional() }),
                steps: [walkToSpotStep(3), { name: 'there', when: () => true, run: () => ({ done: 'at the spot' }) }],
                ...window,
            }),
            {
                params: { at: { x: START.x + 10, z: START.z } },
                timeline: world().player({ at: START }).series(1),
                react: walking(),
            },
        );

    test('a task whose silent does not cover the walk errors on it, naming the task', async () => {
        const r = await run({ silent: [1] });
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toContain(
            `task "walker": its stuck window (${stuckWindowMs(1)} ms) does not cover the spot walk (walkToSpotSilentTicks(3)) (${walkToSpotSilentTicks(3)} ticks); list it in silent`,
        );
        expect(r.sends).toEqual([]);
    });

    test('a task that lists it walks', async () => {
        const r = await run({ silent: [walkToSpotSilentTicks(3)] });
        expect(r.result.reason).toBe('there: at the spot');
    });

    test('a task without silent is not checked', async () => {
        const r = await run({});
        expect(r.result.reason).toBe('there: at the spot');
    });
});

describe('walkToSpotStep: a custom spot and label', () => {
    const START = { x: 3200, z: 3200 };
    const noRoute = fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' }));
    const task = defineTask({
        name: 'walker',
        description: 'custom spot test',
        params: z.object({ want: AtSchema.optional() }),
        silent: [walkToSpotSilentTicks(1)],
        steps: [
            walkToSpotStep<{ want?: At }, object>(1, { at: ctx => ctx.params.want, label: () => 'the bank' }),
            { name: 'there', when: () => true, run: () => ({ done: 'at the spot' }) },
        ],
    });
    const run = (want?: { x: number; z: number }) =>
        simulate(task, {
            params: want ? { want } : {},
            timeline: world().player({ at: START }).series(1),
            react: walking(),
            pathfinder: noRoute,
        });

    test('a failed walk names the spot by the label', async () => {
        const r = await run({ x: START.x + 10, z: START.z });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('the bank');
        expect(r.result.reason).not.toContain('(3210,3200)');
    });

    test('an undefined spot is no walk', async () => {
        const r = await run();
        expect(r.result.reason).toBe('there: at the spot');
        expect(r.result.stepRuns.walk).toBeUndefined();
    });
});

const cast = (a: BotAction): Effect | undefined =>
    a.type === 'clickComponent' && a.componentId === 1167
        ? t =>
              world(t)
                  .player({ at: { x: 3221, z: 3218 } })
                  .inv('Law rune', 0)
                  .build()
        : undefined;

describe('walkToSpotStep: spells', () => {
    // Port Sarim to the Lumbridge courtyard: the cast saves over the run (test/actions/walk-spells.test.ts).
    const FAR = { x: 3027, z: 3218 };
    const GOAL = { x: 3223, z: 3218, tolerance: 0 };
    const runes = world()
        .player({ at: FAR })
        .skill('Magic', 45, 0)
        .inv('Air rune', 3)
        .inv('Earth rune', 1)
        .inv('Law rune', 1);

    const taskWith = (spells?: boolean, at: At = GOAL) =>
        defineTask({
            name: 'spell-walker',
            description: 'spells option test',
            params: z.object({}),
            silent: [walkToSpotSilentTicks(1)],
            steps: [
                walkToSpotStep<object, object>(1, { at: () => at, ...(spells === undefined ? {} : { spells }) }),
                { name: 'there', when: () => true, run: () => ({ done: 'at the spot' }) },
            ],
        });
    const run = (spells?: boolean) =>
        simulate(taskWith(spells), { params: {}, timeline: runes.series(1), react: walking(cast) });

    test('with spells the walk casts the teleport it holds the runes for', async () => {
        const r = await run(true);
        expect(r.result.status).toBe('done');
        expect(r.sends).toContain('cast Lumbridge Teleport');
    });

    test("`at.spells` casts it too, without the step's option", async () => {
        const r = await simulate(taskWith(undefined, { ...GOAL, spells: true }), {
            params: {},
            timeline: runes.series(1),
            react: walking(cast),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toContain('cast Lumbridge Teleport');
    });

    test('by default the walk stays on foot while holding the runes', async () => {
        const r = await run();
        expect(r.result.status).toBe('done');
        expect(r.sends).not.toContain('cast Lumbridge Teleport');
    });
});
