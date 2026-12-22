import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

const DIAMOND = 1601;
const GOLD_BAR = 2357;
const AMULET_MOULD = 1595;

// The Al Kharid furnace (3274,3184), from the tile the power-amulet plan walks to. Crafting 71: no level-up on the way.
test(
    'gem-amulet makes one unstrung Diamond amulet at the furnace',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3275, z: 3186 },
                skills: { Crafting: 71 },
                inventory: [DIAMOND, GOLD_BAR, AMULET_MOULD].map(id => ({ id, count: 1 })),
            },
            async ({ name }) => {
                const run = await runTask(name, 'gem-amulet', { gem: 'Diamond' }, ['minutes:1']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta, detail).toEqual({ Diamond: -1, 'Gold bar': -1, 'Diamond amulet': 1 });
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 1 }),
);
