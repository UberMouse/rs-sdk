import { expect, test } from 'bun:test';
import { Items } from '../../../../sdk/test/utils/save-generator';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Port Sarim dock to the Lumbridge courtyard: about 200 tiles on foot, so the walker casts Lumbridge Teleport
// (the bot holds its runes) and walks the last few tiles.
const PORT_SARIM = { x: 3027, z: 3218 };
const LUMBRIDGE = { x: 3222, z: 3218 };

test(
    'travel casts a spellbook teleport when the bot holds the runes and it saves a long walk',
    async () => {
        await withFixtureBot(
            {
                position: PORT_SARIM,
                skills: { Magic: 45 },
                inventory: [
                    { id: Items.AIR_RUNE, count: 10 },
                    { id: Items.EARTH_RUNE, count: 5 },
                    { id: Items.LAW_RUNE, count: 5 },
                ],
            },
            async ({ name }) => {
                const run = await runTask(name, 'travel', { to: LUMBRIDGE, tolerance: 3, spells: true }, ['minutes:2']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.xpGained.Magic, detail).toBeGreaterThan(0);
                expect(run.result.inventoryDelta['Law rune'], detail).toBe(-1);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 2 }),
);
