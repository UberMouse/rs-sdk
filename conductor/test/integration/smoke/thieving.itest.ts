import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Men around Lumbridge castle: the verified spot in the thieving task description.
const CASTLE = { x: 3222, z: 3218 };

test(
    'thieving task pickpockets Men until the Thieving XP target',
    async () => {
        await withFixtureBot(
            { position: CASTLE },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'thieving',
                    { npc: 'Man', area: { x: CASTLE.x, z: CASTLE.z, radius: 15 } },
                    ['xp:Thieving:400', 'minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.xpGained.Thieving, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

/** A Yew longbow's note: any number of them take one slot. */
const NOTED_YEW_LONGBOW = 856;

test(
    'thieving casts High Alchemy on a noted item inside a stun',
    async () => {
        await withFixtureBot(
            {
                position: CASTLE,
                // Enough HP for several catches; at Thieving 1 about 3 picks in 10 are caught.
                skills: { Magic: 55, Hitpoints: 30 },
                inventory: [
                    { id: NOTED_YEW_LONGBOW, count: 20 },
                    { id: 561, count: 20 },
                    { id: 554, count: 100 },
                ],
            },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'thieving',
                    {
                        npc: 'Man',
                        area: { x: CASTLE.x, z: CASTLE.z, radius: 15 },
                        alch: [NOTED_YEW_LONGBOW],
                    },
                    ['xp:Magic:2000', 'minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.xpGained.Magic, detail).toBeGreaterThan(0);
                expect(run.result.xpGained.Thieving, detail).toBeGreaterThan(0);
                expect(run.result.inventoryDelta['Yew longbow'], detail).toBeLessThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);
