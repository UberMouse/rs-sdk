import { expect, test } from 'bun:test';
import { Items } from '../../../../sdk/test/utils/save-generator';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Rune Mysteries (63) complete and the Ardougne Teleport scroll of Plague City (165) read.
const VARPS = { 63: 6, 165: 30 };
// In the essence mine (map square 45_75).
const MINE = { x: 2907, z: 4836 };
const RUNE_PICKAXE = 1275;
const BODY_TALISMAN = 1446;
const LAW = 563;
const WATER = 555;
const AIR = 556;
const FIRE = 554;
const LAW_TALISMAN = 1458;

test(
    'runecraft-loop finishes the trip it starts in the mine and is done when the runes are spent',
    async () => {
        await withFixtureBot(
            {
                position: MINE,
                skills: { Runecraft: 20, Magic: 66, Mining: 85, Attack: 60 },
                inventory: [
                    { id: RUNE_PICKAXE, count: 1 },
                    { id: BODY_TALISMAN, count: 1 },
                    // One trip's runes: the next needs three more of each.
                    { id: LAW, count: 3 },
                    { id: WATER, count: 3 },
                    { id: AIR, count: 3 },
                    ...Array.from({ length: 20 }, () => ({ id: Items.RUNE_ESSENCE, count: 1 })),
                ],
                varps: VARPS,
            },
            async ({ name }) => {
                const run = await runTask(name, 'runecraft-loop', { altar: 'body' }, ['ticks:600']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.code, detail).toBe('runes-spent');
                expect(run.result.xpGained.Runecraft, detail).toBeGreaterThan(0);
                expect(run.result.inventoryDelta['Rune essence'], detail).toBe(-20);
                // Back in East Ardougne, by the teleport from the temple.
                expect(run.result.finalPos.x, detail).toBeLessThan(2750);
                expect(run.result.finalPos.z, detail).toBeLessThan(4000);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 4 }),
);

test(
    'runecraft-loop at the Law altar goes on from Falador: banks the pickaxe, sails, binds and is back at Varrock',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3012, z: 3358 },
                skills: { Runecraft: 54, Magic: 66, Mining: 85, Attack: 60 },
                inventory: [
                    { id: LAW, count: 5 },
                    { id: AIR, count: 6 },
                    ...Array.from({ length: 25 }, () => ({ id: Items.RUNE_ESSENCE, count: 1 })),
                ],
                equipment: [{ id: RUNE_PICKAXE, count: 1, slot: 3 }],
                // No Water rune: the loop is done at the Varrock bank, before a second trip.
                bank: [
                    { id: LAW_TALISMAN, count: 1 },
                    { id: FIRE, count: 1 },
                ],
                varps: VARPS,
            },
            async ({ name }) => {
                const run = await runTask(name, 'runecraft-loop', { altar: 'law' }, ['ticks:600']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.code, detail).toBe('runes-spent');
                expect(run.result.inventoryDelta['Rune essence'], detail).toBe(-25);
                expect(run.result.xpGained.Runecraft, detail).toBeGreaterThan(0);
                // By the Varrock East bank.
                expect(run.result.finalPos.x, detail).toBeGreaterThan(3200);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 4 }),
);
