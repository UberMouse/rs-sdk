import { expect, test } from 'bun:test';
import { Items } from '../../../../sdk/test/utils/save-generator';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Where Camelot Teleport lands.
const CAMELOT = { x: 2757, z: 3478 };

test(
    'teleport-xp casts Camelot Teleport three times where it stands',
    async () => {
        await withFixtureBot(
            {
                position: CAMELOT,
                skills: { Magic: 45 },
                inventory: [
                    { id: Items.AIR_RUNE, count: 20 },
                    { id: Items.LAW_RUNE, count: 5 },
                ],
            },
            async ({ name }) => {
                const run = await runTask(name, 'teleport-xp', { spell: 'camelot', casts: 3 }, ['minutes:1']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.xpGained.Magic, detail).toBeGreaterThan(0);
                expect(run.result.inventoryDelta['Law rune'], detail).toBe(-3);
                expect(run.result.inventoryDelta['Air rune'], detail).toBe(-15);
                expect(
                    Math.max(Math.abs(run.result.finalPos.x - CAMELOT.x), Math.abs(run.result.finalPos.z - CAMELOT.z)),
                ).toBeLessThanOrEqual(3);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 1 }),
);
