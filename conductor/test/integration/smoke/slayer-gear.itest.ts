import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, runTask, withFixtureBot } from '../harness';

// The Slayer task varps (server/content/pack/varp.pack): kills left and the task id (skill_slayer/configs/slayer.constant).
// The gear errands of slayer-chaeldar (lib/slayer/phases.ts, lib/slayer/spots.ts): a file of its own, as the plans' file runs close to the file budget.
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const ROCKSLUGS = 51;
const COCKATRICE = 44;
// Lost City done (varp zanaris = 6): without it Chaeldar's plan starts nothing.
const LOST_CITY = 147;
const DRAMEN_STAFF = 772;
const COINS = 995;
const GEM = 4155;
const SALMON = 329;
const TROUT = 333;
const SKILLS = { Attack: 80, Strength: 80, Defence: 50, Hitpoints: 60 };
const FISH = Array.from({ length: 10 }, (_, i) => ({ id: i % 2 ? SALMON : TROUT, count: 1 }));

test(
    'slayer-chaeldar buys a Bag of salt, fights rockslugs in the Fremennik Slayer Dungeon with the finisher and goes back for the next task',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3094, z: 3492 },
                skills: { ...SKILLS, Slayer: 20 },
                inventory: [{ id: COINS, count: 2000 }, { id: GEM, count: 1 }, { id: DRAMEN_STAFF, count: 1 }, ...FISH],
                varps: { [LOST_CITY]: 6, [SLAYER_COUNT]: 2, [SLAYER_TARGET]: ROCKSLUGS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['xp:slayer:500', 'minutes:8']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                const runs = (phase: string) =>
                    run.result.phases?.find((p: { phase: string }) => p.phase === phase)?.runs ?? 0;
                expect(runs('gear-buy'), detail).toBe(1);
                expect(runs('fight'), detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 8 }),
);

test(
    'slayer-chaeldar buys a Mirror shield for cockatrice, fights with it worn and puts the kiteshield back when the task is done',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3094, z: 3492 },
                skills: { ...SKILLS, Defence: 50, Slayer: 25 },
                inventory: [{ id: COINS, count: 6000 }, { id: GEM, count: 1 }, { id: DRAMEN_STAFF, count: 1 }, ...FISH],
                // A rune scimitar (Attack 40) and kiteshield (Defence 40): the kiteshield goes back on after the Mirror shield.
                equipment: [
                    { id: 1333, count: 1, slot: 3 },
                    { id: 1201, count: 1, slot: 5 },
                ],
                varps: { [LOST_CITY]: 6, [SLAYER_COUNT]: 1, [SLAYER_TARGET]: COCKATRICE },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['minutes:4']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                const runs = (phase: string) =>
                    run.result.phases?.find((p: { phase: string }) => p.phase === phase)?.runs ?? 0;
                expect(runs('gear-buy'), detail).toBe(1);
                expect(runs('fight'), detail).toBeGreaterThanOrEqual(1);
                const regear = (run.result.phases ?? [])
                    .filter((p: { phase: string }) => p.phase.startsWith('regear'))
                    .reduce((n: number, p: { runs: number }) => n + p.runs, 0);
                expect(regear, detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 4 }),
);

// The state of lib:slayer-setup-cluttered-pack: a full pack of leftovers at Varrock west bank, coins banked. The gear-coins
// phase (lib/slayer/phases.ts) banks all but what the plan keeps, then withdraws the coins it lacks (not `upTo`).
test(
    'the gear-coins bank step deposits a cluttered pack and withdraws the coins it lacks',
    async () => {
        const clutter = [
            { id: 2890, count: 1 },
            { id: 199, count: 1 },
            { id: 554, count: 300 },
            { id: 557, count: 60 },
            { id: 556, count: 90 },
            { id: 558, count: 50 },
            { id: 563, count: 5 },
            ...Array.from({ length: 21 }, () => ({ id: 373, count: 1 })),
        ];
        await withFixtureBot(
            {
                position: { x: 3185, z: 3436 },
                skills: { ...SKILLS, Slayer: 60 },
                inventory: clutter,
                equipment: [{ id: 1305, count: 1, slot: 3 }],
                bank: [
                    { id: COINS, count: 5000 },
                    { id: 373, count: 100 },
                ],
            },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'bank',
                    {
                        area: { x: 3185, z: 3436, radius: 6 },
                        depositAllExcept: ['Coins', 'Law rune', 'Air rune', 'Earth rune', 'Dragon longsword'],
                        withdraw: [{ item: 'Coins', count: 200 }],
                    },
                    ['ticks:600'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta.Coins, detail).toBe(200);
                expect(run.result.inventoryDelta.Swordfish, detail).toBe(-21);
                expect(run.result.inventoryDelta['Elemental shield'], detail).toBe(-1);
                expect(run.result.inventoryDelta['Fire rune'], detail).toBe(-300);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);
