import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

const FLAMTAER_HAMMER = 3678;
const PLANK = 960;
const LIMESTONE_BRICK = 3420;
const SWAMP_PASTE = 1941;

test(
    "temple task adds a set to the pool and repairs the walls until it is used up, then ends 'pool-empty'",
    async () => {
        await withFixtureBot(
            {
                position: { x: 3503, z: 3316 },
                skills: { Crafting: 82, Hitpoints: 80, Defence: 80 },
                inventory: [
                    { id: FLAMTAER_HAMMER, count: 1 },
                    { id: PLANK, count: 1 },
                    { id: LIMESTONE_BRICK, count: 1 },
                    { id: SWAMP_PASTE, count: 5 },
                ],
                varps: { 339: 50 },
            },
            async ({ name }) => {
                const r = await runTask(name, 'temple', {}, ['minutes:2']);
                const shown = `${JSON.stringify(r.result)}\n${r.stderr}`;
                expect(r.result.code, shown).toBe('pool-empty');
                expect(r.result.xpGained.Crafting, shown).toBeGreaterThan(7_000);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 2 }),
);
