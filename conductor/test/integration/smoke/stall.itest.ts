import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

test(
    "stall fills the pack at the Baker's stall, and no guard comes",
    async () => {
        await withFixtureBot(
            { position: { x: 2671, z: 3310 }, skills: { Thieving: 30, Hitpoints: 30 }, inventory: [] },
            async ({ name }) => {
                const params = { loot: ['Bread', 'Cake', 'Chocolate slice'], count: 5 };
                const run = await runTask(name, 'stall', params, ['minutes:2']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.reason, detail).toContain('5 held');
                expect(run.result.hp.current, detail).toBe(30);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 2 }),
);
