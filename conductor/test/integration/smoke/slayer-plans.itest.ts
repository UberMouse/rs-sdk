import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, runTask, withFixtureBot } from '../harness';

// The Slayer task varps (server/content/pack/varp.pack): kills left and the task id (skill_slayer/configs/slayer.constant).
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const CRAWLING_HANDS = 39;
// Priest in Peril (varp 302): 60 is the quest done, 61 the barrier talk made. Drezel at 60 gives the dagger instead of the talk
// when none is held (pack, bank or worn).
const PRIEST_IN_PERIL = 302;
const WOLFBANE = 2952;
const GREEN_DRAGONS = 24;
// Lost City done (varp zanaris = 6): without it Chaeldar's plan starts nothing.
const LOST_CITY = 147;
const DRAMEN_STAFF = 772;
const GEM = 4155;
const SALMON = 329;
const TROUT = 333;
const SKILLS = { Attack: 80, Strength: 80, Defence: 50, Hitpoints: 60 };
const FISH = Array.from({ length: 10 }, (_, i) => ({ id: i % 2 ? SALMON : TROUT, count: 1 }));

// Turael's spot (wiki/npcs/turael.md): no other itest stands there.
const TURAEL = { x: 2931, z: 3536 };

test(
    'slayer-master takes the Turael reroll of a task he does not hand out',
    async () => {
        await withFixtureBot(
            {
                position: TURAEL,
                skills: SKILLS,
                inventory: [{ id: GEM, count: 1 }],
                varps: { [SLAYER_COUNT]: 25, [SLAYER_TARGET]: GREEN_DRAGONS },
            },
            async ({ name }) => {
                const run = await runTask(name, 'slayer-master', { master: 'Turael', reroll: true }, ['minutes:3']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.code, detail).toBe('assigned');
                expect(String(run.result.reason), detail).toMatch(/Turael assigned: kill \d+ /);
                expect(String(run.result.reason), detail).not.toMatch(/Green Dragons/);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

test(
    'slayer-chaeldar makes the barrier talk at quest stage 60, passes the barrier and fights in the Tower',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3094, z: 3492 },
                skills: { ...SKILLS, Slayer: 10 },
                inventory: [{ id: GEM, count: 1 }, { id: DRAMEN_STAFF, count: 1 }, ...FISH],
                bank: [{ id: WOLFBANE, count: 1 }],
                varps: { [LOST_CITY]: 6, [SLAYER_COUNT]: 1, [SLAYER_TARGET]: CRAWLING_HANDS, [PRIEST_IN_PERIL]: 60 },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['xp:slayer:200', 'ticks:500']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                const runs = (phase: string) =>
                    run.result.phases?.find((p: { phase: string }) => p.phase === phase)?.runs ?? 0;
                expect(runs('tower-drezel'), detail).toBe(1);
                expect(runs('tower-barrier'), detail).toBeGreaterThanOrEqual(1);
                expect(runs('fight'), detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 4 }),
);
