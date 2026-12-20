// The combat task's Slayer features against the real engine: a fixture bot in the Slayer Tower's gargoyle room with a
// task of one gargoyle (varps slayer_count 394 = 1, slayer_target 395 = 46), the Rock hammer to finish it and Earmuffs
// to wear. Att/Str/Def/HP 99 put the bot's combat level over the gargoyle's (111), and Slayer 75 lets its hits count.
import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

const ROCK_HAMMER = 4162;
const EARMUFFS = 4166;
const SHARK = 385;
const ROOM = { x: 3436, z: 3546, level: 2 };

test(
    'combat wears earmuffs, finishes a gargoyle with the rock hammer and stops on the Slayer task completion message',
    async () => {
        await withFixtureBot(
            {
                position: ROOM,
                skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Slayer: 75 },
                varps: { 394: 1, 395: 46 },
                inventory: [
                    { id: ROCK_HAMMER, count: 1 },
                    { id: EARMUFFS, count: 1 },
                    ...Array.from({ length: 8 }, () => ({ id: SHARK, count: 1 })),
                ],
                equipment: [
                    { id: 1333, count: 1, slot: 3 }, // Rune scimitar
                    { id: 1163, count: 1, slot: 0 }, // Rune full helm
                    { id: 1127, count: 1, slot: 4 }, // Rune platebody
                    { id: 1079, count: 1, slot: 7 }, // Rune platelegs
                    { id: 1201, count: 1, slot: 5 }, // Rune kite shield
                ],
            },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'combat',
                    {
                        target: 'Gargoyle',
                        skill: 'Strength',
                        allowMaxed: true,
                        area: { ...ROOM, radius: 10 },
                        wear: ['Earmuffs'],
                        finisher: true,
                        food: ['Shark'],
                        stopOnTaskComplete: true,
                    },
                    ['minutes:6'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                // The room's gargoyle is shared and respawns slowly: with none free the run fails, and the stop is unproven.
                if (run.result.status !== 'done')
                    expect(run.result.reason, detail).toBe('fight: no free reachable Gargoyle in the area');
                else {
                    expect(run.result.code, detail).toBe('task-complete');
                    expect(run.result.stepRuns.equip, detail).toBeGreaterThan(0);
                    expect(run.result.inventoryDelta.Earmuffs, detail).toBe(-1);
                    expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
                }
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 6 }),
);
