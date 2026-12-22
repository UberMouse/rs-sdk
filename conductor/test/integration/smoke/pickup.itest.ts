import { expect, test } from 'bun:test';
import { connectSdk, disconnectQuietly } from '../../../lib/env';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// The knife ground spawn SE of Lumbridge castle: the verified spot in the pickup task description.
const KNIFE_SPAWN = { x: 3224, z: 3202 };

test(
    'pickup task picks up the knife spawn',
    async () => {
        await withFixtureBot(
            { position: KNIFE_SPAWN },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'pickup',
                    { area: { x: KNIFE_SPAWN.x, z: KNIFE_SPAWN.z, radius: 4 }, items: [{ item: 'Knife', count: 1 }] },
                    ['minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta.Knife, detail).toBe(1);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

// The Digsite Panning tray: a single ground spawn on a Table (map m52_52), blocked tile, taken from the tile beside it.
const TRAY_SPAWN = { x: 3369, z: 3378 };

test(
    'pickup task takes the Panning tray lying on a Table from an adjacent tile',
    async () => {
        await withFixtureBot(
            { position: { x: TRAY_SPAWN.x, z: TRAY_SPAWN.z + 4 } },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'pickup',
                    {
                        area: { x: TRAY_SPAWN.x, z: TRAY_SPAWN.z + 1, radius: 4 },
                        items: [{ item: 'Panning tray', count: 1 }],
                    },
                    ['minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta['Panning tray'], detail).toBe(1);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

test(
    'pickup task holds Protect from Magic at the area and switches it off at the end',
    async () => {
        await withFixtureBot(
            { position: KNIFE_SPAWN, skills: { Prayer: 43 } },
            async ({ name, env }) => {
                const run = await runTask(
                    name,
                    'pickup',
                    {
                        area: { x: KNIFE_SPAWN.x, z: KNIFE_SPAWN.z, radius: 4 },
                        items: [{ item: 'Knife', count: 1 }],
                        protect: 'Protect from Magic',
                    },
                    ['minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.stepRuns['interrupt:protect'], detail).toBeGreaterThan(0);
                const sdk = await connectSdk(env, 'observe');
                try {
                    const state = await sdk.waitForReady();
                    expect(state.prayers.activePrayers[12], detail).toBeFalse();
                } finally {
                    await disconnectQuietly(sdk);
                }
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

// The Wine of zamorak on the Chaos Temple's table north of Falador, whose take burns: taken with Telekinetic Grab.
const WINE_SPAWN = { x: 2930, z: 3515 };

test(
    'pickup task takes the Chaos Temple wine with Telekinetic Grab, unharmed',
    async () => {
        await withFixtureBot(
            {
                position: { x: WINE_SPAWN.x, z: WINE_SPAWN.z - 2 },
                skills: { Magic: 33, Hitpoints: 30, Attack: 40, Strength: 40, Defence: 40 },
                inventory: [
                    { id: 563, count: 3 },
                    { id: 556, count: 3 },
                ],
            },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'pickup',
                    {
                        area: { ...WINE_SPAWN, radius: 4 },
                        items: [{ item: 'Wine of zamorak', tiles: [WINE_SPAWN] }],
                        telegrab: true,
                        ignoreAttackers: true,
                    },
                    ['minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta['Wine of zamorak'], detail).toBe(1);
                expect(run.result.hp?.current, detail).toBe(30);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);
