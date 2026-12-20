import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, withFixtureBot } from '../harness';

// The Slayer task varps (server/content/pack/varp.pack): kills left and the task id (skill_slayer/configs/slayer.constant).
// The gear errands of slayer-vannaka (lib/slayer/phases.ts, lib/slayer/spots.ts): a file of its own, as the plans' file runs close to the file budget.
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const ROCKSLUGS = 51;
const COCKATRICE = 44;
const COINS = 995;
const GEM = 4155;
const SALMON = 329;
const TROUT = 333;
const SKILLS = { Attack: 60, Strength: 60, Defence: 50, Hitpoints: 55 };
const FISH = Array.from({ length: 10 }, (_, i) => ({ id: i % 2 ? SALMON : TROUT, count: 1 }));

test(
    'slayer-vannaka buys a Bag of salt, fights rockslugs in the Fremennik Slayer Dungeon with the finisher and goes back for the next task',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3094, z: 3492 },
                skills: { ...SKILLS, Slayer: 20 },
                inventory: [{ id: COINS, count: 2000 }, { id: GEM, count: 1 }, ...FISH],
                varps: { [SLAYER_COUNT]: 2, [SLAYER_TARGET]: ROCKSLUGS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-vannaka.ts', ['xp:slayer:500', 'minutes:8']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                const runs = (phase: string) =>
                    run.result.phases?.find((p: { phase: string }) => p.phase === phase)?.runs ?? 0;
                expect(runs('buy-bag-of-salt'), detail).toBe(1);
                expect(runs('fight-rockslugs-attack'), detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 8 }),
);

test(
    'slayer-vannaka buys a Mirror shield for cockatrice, fights with it worn and puts the kiteshield back when the task is done',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3094, z: 3492 },
                skills: { ...SKILLS, Defence: 50, Slayer: 25 },
                inventory: [{ id: COINS, count: 6000 }, { id: GEM, count: 1 }, ...FISH],
                // A rune scimitar (Attack 40) and kiteshield (Defence 40): the kiteshield goes back on after the Mirror shield.
                equipment: [
                    { id: 1333, count: 1, slot: 3 },
                    { id: 1201, count: 1, slot: 5 },
                ],
                varps: { [SLAYER_COUNT]: 1, [SLAYER_TARGET]: COCKATRICE },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-vannaka.ts', ['minutes:4']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                const runs = (phase: string) =>
                    run.result.phases?.find((p: { phase: string }) => p.phase === phase)?.runs ?? 0;
                expect(runs('buy-mirror-shield'), detail).toBe(1);
                expect(runs('fight-cockatrice-attack'), detail).toBeGreaterThanOrEqual(1);
                const regear = (run.result.phases ?? [])
                    .filter((p: { phase: string }) => p.phase.startsWith('regear-shield-'))
                    .reduce((n: number, p: { runs: number }) => n + p.runs, 0);
                expect(regear, detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 4 }),
);
