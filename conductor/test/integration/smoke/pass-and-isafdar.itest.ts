// The tasks of Underground Pass and Regicide, each on a short stretch of its own place.
import { expect, test } from 'bun:test';
import { configId } from '../../../lib/packs';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

const obj = (name: string) => configId('obj', name)!;
const [BIOHAZARD, UPASS, PASS_BITS, ELENA, REGICIDE] = [68, 161, 162, 165, 328];
/** The Pass done: its bridges and doors as a quester finds them, and the grid's three bands at 4, 3 and 4. */
const PASS_DONE = { [BIOHAZARD]: 16, [ELENA]: 30, [UPASS]: 10, [PASS_BITS]: 343 * 2 ** 22 };
const SKILLS = { Hitpoints: 61, Defence: 70, Agility: 60, Thieving: 57, Ranged: 25, Crafting: 59, Cooking: 50 };
const food = (count: number) => Array.from({ length: count }, () => ({ id: obj('swordfish'), count: 1 }));
const limit = ['minutes:3'];

const cases = [
    {
        task: 'underground-pass',
        what: 'walks from the platforms to the temple doors',
        params: { to: 'platforms', spot: { x: 2145, z: 4647, level: 1 } },
        spec: { position: { x: 2131, z: 4601, level: 1 }, varps: PASS_DONE, inventory: food(10) },
    },
    {
        task: 'isafdar',
        what: 'walks from the cave to Lord Iorwerth',
        params: { spot: { x: 2205, z: 3254 }, within: 5, dense: true },
        spec: {
            position: { x: 2312, z: 3216 },
            varps: { ...PASS_DONE, [REGICIDE]: 8 },
            inventory: food(10),
        },
    },
    {
        task: 'regicide-still',
        what: 'fills the barrel with naphtha',
        params: {},
        spec: {
            position: { x: 2927, z: 3209 },
            varps: { ...PASS_DONE, [REGICIDE]: 11 },
            inventory: [
                { id: obj('regicide_barrel_tar'), count: 1 },
                ...Array.from({ length: 7 }, () => ({ id: obj('coal'), count: 1 })),
            ],
        },
        code: 'distilled',
    },
];

for (const c of cases)
    test(
        `${c.task} ${c.what}`,
        async () => {
            await withFixtureBot(
                { skills: SKILLS, ...c.spec },
                async ({ name }) => {
                    const run = await runTask(name, c.task, c.params, limit);
                    const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                    expect(run.result.status, detail).toBe('done');
                    if (c.code) expect(run.result.code, detail).toBe(c.code);
                },
                { connect: false },
            );
        },
        itestTimeout({ taskMinutes: 3 }),
    );
