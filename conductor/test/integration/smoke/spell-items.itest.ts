import { expect, test } from 'bun:test';
import { Items } from '../../../../sdk/test/utils/save-generator';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Varrock West bank: open ground; the task never moves.
const SPAWN = { x: 3185, z: 3436 };
const IRON_ORE = 440;
const STAFF_OF_FIRE = 1387;
const WEAPON_SLOT = 3;
const ORES = 5;

test(
    'spell-items superheats every iron ore with a worn Staff of fire, then ends done',
    async () => {
        await withFixtureBot(
            {
                position: SPAWN,
                skills: { Magic: 43, Smithing: 15 },
                inventory: [
                    ...Array.from({ length: ORES }, () => ({ id: IRON_ORE, count: 1 })),
                    { id: Items.NATURE_RUNE, count: 10 },
                ],
                equipment: [{ id: STAFF_OF_FIRE, count: 1, slot: WEAPON_SLOT }],
            },
            async ({ name }) => {
                const run = await runTask(name, 'spell-items', { spell: 'superheat', item: '^iron ore$' }, [
                    'minutes:2',
                ]);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta['Iron bar'], detail).toBe(ORES);
                expect(run.result.inventoryDelta['Iron ore'], detail).toBe(-ORES);
                expect(run.result.xpGained.Smithing, detail).toBeGreaterThan(0);
                expect(run.result.xpGained.Magic, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 2 }),
);

const STRUNG_YEW_LONGBOW = 855;
const UNSTRUNG_YEW_LONGBOW = 66;

test(
    'spell-items High Alchemy casts only on the listed obj ids of a shared name',
    async () => {
        await withFixtureBot(
            {
                position: SPAWN,
                skills: { Magic: 55 },
                inventory: [
                    { id: UNSTRUNG_YEW_LONGBOW, count: 1 },
                    { id: STRUNG_YEW_LONGBOW, count: 1 },
                    { id: Items.NATURE_RUNE, count: 5 },
                ],
                equipment: [{ id: STAFF_OF_FIRE, count: 1, slot: WEAPON_SLOT }],
            },
            async ({ name }) => {
                const params = { spell: 'high-alchemy', item: '^Yew longbow$', ids: [STRUNG_YEW_LONGBOW] };
                const run = await runTask(name, 'spell-items', params, ['minutes:2']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta['Nature rune'], detail).toBe(-1);
                expect(run.result.inventoryDelta['Yew longbow'], detail).toBe(-1);
                expect(run.result.reason, detail).toContain('after 1 casts');
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 2 }),
);
