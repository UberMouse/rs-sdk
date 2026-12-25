import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, withFixtureBot } from '../harness';

// Karamja's Slayer spots (lib/slayer/spots.ts KARAMJA_SPOTS and the monkeys): the plan pays Captain Tobias at Port Sarim, crosses the
// gangplank at Musa Point, walks to the spot and fights. The Slayer task varps (server/content/pack/varp.pack): kills left and the task id
// (skill_slayer/configs/slayer.constant: monkeys 1, lesser demons 28).
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const MONKEYS = 1;
const LESSER_DEMONS = 28;
// Lost City done (varp zanaris = 6): without it Chaeldar's plan starts nothing.
const LOST_CITY = 147;
const DRAMEN_STAFF = 772;
const GEM = 4155;
const SWORDFISH = 373;
const COINS = 995;
const DRAGON_LONGSWORD = 1305;
const FISH = Array.from({ length: 10 }, () => ({ id: SWORDFISH, count: 1 }));
/** Where the gangplank from Karamja lands, on the Port Sarim quay (3030,3218 is a walled-in tile); the ships.itest legs use the same dock, with their own bots. */
const QUAY = { x: 3029, z: 3217 };
const runs = (run: { result: { phases?: { phase: string; runs?: number }[] } }, phase: string) =>
    run.result.phases?.find(p => p.phase === phase)?.runs ?? 0;

test(
    'slayer-chaeldar sails to Karamja for a monkeys task, fights them by the volcano and gains Slayer XP',
    async () => {
        await withFixtureBot(
            {
                position: QUAY,
                skills: { Attack: 70, Strength: 70, Defence: 60, Hitpoints: 70, Slayer: 20 },
                inventory: [{ id: COINS, count: 400 }, { id: GEM, count: 1 }, { id: DRAMEN_STAFF, count: 1 }, ...FISH],
                varps: { [LOST_CITY]: 6, [SLAYER_COUNT]: 4, [SLAYER_TARGET]: MONKEYS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['xp:slayer:100', 'ticks:2500']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(runs(run, 'sail-in'), detail).toBe(1);
                expect(runs(run, 'fight-sparse'), detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 4 }),
);

test(
    'slayer-chaeldar sails to Karamja for lesser demons, fights them in the volcano dungeon and sails back',
    async () => {
        await withFixtureBot(
            {
                position: QUAY,
                skills: {
                    Attack: 99,
                    Strength: 99,
                    Defence: 99,
                    Hitpoints: 99,
                    Prayer: 88,
                    Slayer: 71,
                },
                inventory: [{ id: COINS, count: 400 }, { id: GEM, count: 1 }, { id: DRAMEN_STAFF, count: 1 }, ...FISH],
                equipment: [{ id: DRAGON_LONGSWORD, count: 1, slot: 3 }],
                varps: { [LOST_CITY]: 6, [SLAYER_COUNT]: 1, [SLAYER_TARGET]: LESSER_DEMONS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['ticks:2200']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(runs(run, 'sail-in'), detail).toBeGreaterThanOrEqual(1);
                expect(runs(run, 'fight-sparse'), detail).toBeGreaterThanOrEqual(1);
                // The kill ended the task: the boat back, then the master.
                expect(runs(run, 'sail-home'), detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(500);
                // Demons left on the bot are fought out once, not hunted down across the area.
                expect(runs(run, 'finish'), detail).toBeLessThanOrEqual(5);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 15 }),
);
