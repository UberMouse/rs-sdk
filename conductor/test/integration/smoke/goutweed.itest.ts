import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// The Troll Stronghold storeroom, where a knockout lands (tasks/goutweed.ts); its guards are shared but hunt each
// player apart, and a crate is never used up.
const LANDING = { x: 2865, z: 10088 };
const EADGAR_QUEST = 335;
const TROLL_QUEST = 317;

test(
    'goutweed task steals three without a patrol catching it',
    async () => {
        await withFixtureBot(
            {
                position: LANDING,
                skills: { Hitpoints: 60, Agility: 60 },
                varps: { [EADGAR_QUEST]: 110, [TROLL_QUEST]: 50 },
            },
            async ({ name }) => {
                const run = await runTask(name, 'goutweed', { count: 3 }, ['minutes:3']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta.Goutweed, detail).toBe(3);
                expect(run.result.diagnostics, detail).toMatchObject({ caught: 0 });
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);
