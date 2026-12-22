import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

test(
    'eat task eats from the pack',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3222, z: 3218 },
                skills: { Hitpoints: 50 },
                // Above the low-HP guard's line, so the eat is the task's own step.
                current: { Hitpoints: 30 },
                inventory: [
                    { id: 373, count: 1 },
                    { id: 373, count: 1 },
                    { id: 373, count: 1 },
                ],
            },
            async ({ name }) => {
                const run = await runTask(name, 'eat', { food: 'Swordfish', to: 0.8 }, ['minutes:1']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta.Swordfish, detail).toBeLessThan(0);
                expect(run.result.stepRuns.eat, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 1 }),
);
