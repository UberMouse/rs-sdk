import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

const DIARY = 3395;
const TARROMIN_UNF = 95;
const ASHES = 592;

test(
    "read task turns Herbi Flax's diary to its last page, after which Tarromin and Ashes make Serum 207",
    async () => {
        await withFixtureBot(
            {
                position: { x: 3222, z: 3218 },
                skills: { Herblore: 15 },
                inventory: [
                    { id: DIARY, count: 1 },
                    { id: TARROMIN_UNF, count: 1 },
                    { id: ASHES, count: 1 },
                ],
            },
            async ({ name }) => {
                const read = await runTask(name, 'read', { item: '^Diary$', lastPage: 'Index of Solution' }, [
                    'minutes:1',
                ]);
                expect(read.result.reason, `${JSON.stringify(read.result)}\n${read.stderr}`).toBe(
                    'read: read to its last page (12 turns)',
                );
                const brew = await runTask(name, 'herblore', { mode: 'finish' }, ['minutes:1']);
                expect(brew.result.xpGained.Herblore, `${JSON.stringify(brew.result)}\n${brew.stderr}`).toBe(1250);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 1 }) * 2,
);
