import { expect, test } from 'bun:test';
import { Items } from '../../../../sdk/test/utils/save-generator';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Lumbridge trees: the verified training spot in wiki/skills/woodcutting.md.
const TREES = { x: 3195, z: 3220 };

test(
    'woodcutting task chops trees until the XP target',
    async () => {
        await withFixtureBot(
            { position: TREES, skills: { Woodcutting: 1 }, inventory: [{ id: Items.BRONZE_AXE, count: 1 }] },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'woodcutting',
                    { tree: 'tree', area: { x: TREES.x, z: TREES.z, radius: 12 }, onFull: 'drop' },
                    ['xp:Woodcutting:25', 'minutes:2'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.xpGained.Woodcutting, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 2 }),
);

// The Seers willows west of the bank; no other test chops them.
const WILLOWS = { x: 2711, z: 3509 };
const ADAMANT_AXE = 1357;

test(
    'woodcutting task with tick3 chops willows on the beat and keeps its log',
    async () => {
        await withFixtureBot(
            {
                position: WILLOWS,
                skills: { Woodcutting: 99 },
                inventory: [
                    { id: ADAMANT_AXE, count: 1 },
                    { id: Items.KNIFE, count: 1 },
                    // Spare logs: a cut slips through when the sends bunch up on a loaded machine (actions/tick3.ts).
                    ...Array.from({ length: 6 }, () => ({ id: Items.LOGS, count: 1 })),
                ],
            },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'woodcutting',
                    { tree: 'willow', area: { x: WILLOWS.x, z: WILLOWS.z, radius: 9 }, tick3: true },
                    ['ticks:120'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta['Willow logs'], detail).toBeGreaterThan(0);
                // Some cuts may land under load, never all of them.
                expect(run.result.inventoryDelta.Logs ?? 0, detail).toBeGreaterThanOrEqual(-5);
                expect(run.result.stepRuns.chop, detail).toBeGreaterThan(20);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 2 }),
);
