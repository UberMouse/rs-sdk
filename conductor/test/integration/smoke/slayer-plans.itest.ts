import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, runTask, withFixtureBot } from '../harness';

// The Slayer task varps (server/content/pack/varp.pack): kills left and the task id (skill_slayer/configs/slayer.constant).
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const HILL_GIANTS = 14;
const CRAWLING_HANDS = 39;
// Priest in Peril (varp 302): 60 is the quest done, 61 the barrier talk made. Drezel at 60 gives the dagger instead of the talk
// when none is held (pack, bank or worn).
const PRIEST_IN_PERIL = 302;
const WOLFBANE = 2952;
const GREEN_DRAGONS = 24;
const GEM = 4155;
const SALMON = 329;
const TROUT = 333;
const SKILLS = { Attack: 60, Strength: 60, Defence: 50, Hitpoints: 55 };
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
    'slayer-vannaka reads the gem, fights the task to its end and asks Vannaka for the next',
    async () => {
        await withFixtureBot(
            {
                // The Edgeville bank: the plan walks down to the hill giants (3107,9834) and back to Vannaka.
                position: { x: 3094, z: 3492 },
                skills: SKILLS,
                inventory: [{ id: 995, count: 1000 }, { id: GEM, count: 1 }, ...FISH],
                varps: { [SLAYER_COUNT]: 1, [SLAYER_TARGET]: HILL_GIANTS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-vannaka.ts', ['minutes:5']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                // A fight phase is named for the melee skill it trains (Attack first on this account).
                const runs = (phase: string) =>
                    run.result.phases?.find((p: { phase: string }) => p.phase === phase)?.runs ?? 0;
                expect(runs('slayer-check'), detail).toBe(1);
                expect(runs('fight-hill-giants-attack'), detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
                // The completion message ended the fight, and the plan went back to the master.
                expect(runs('slayer-assign'), detail).toBeGreaterThanOrEqual(1);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 5 }),
);

test(
    'slayer-turael makes the barrier talk at quest stage 60, passes the barrier and fights in the Tower',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3094, z: 3492 },
                skills: { ...SKILLS, Slayer: 10 },
                inventory: [{ id: GEM, count: 1 }, ...FISH],
                bank: [{ id: WOLFBANE, count: 1 }],
                varps: { [SLAYER_COUNT]: 1, [SLAYER_TARGET]: CRAWLING_HANDS, [PRIEST_IN_PERIL]: 60 },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-turael.ts', ['xp:slayer:200', 'minutes:4']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                const runs = (phase: string) =>
                    run.result.phases?.find((p: { phase: string }) => p.phase === phase)?.runs ?? 0;
                expect(runs('tower-drezel'), detail).toBe(1);
                expect(runs('tower-barrier'), detail).toBe(1);
                expect(runs('fight-crawling-hands-attack'), detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 4 }),
);
