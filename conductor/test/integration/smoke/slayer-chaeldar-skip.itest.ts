import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, withFixtureBot } from '../harness';

// A Rockslugs task of 67 (a spot exists, but its ~4.1 Slayer XP a tick is under the skip floor: lib/slayer/yield.ts): the plan leaves
// Zanaris and rerolls it at Turael, whose new task is then the one fought, instead of walking to the Fremennik dungeon. The same
// account is the library save slayer-chaeldar-skip-rockslugs.
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const LOST_CITY = 147;
const PRIEST_IN_PERIL = 302;
const ROCKSLUGS = 51;
const GEM = 4155;
const DRAMEN_STAFF = 772;
const DRAGON_LONGSWORD = 1305;
const SWORDFISH = 373;
const COINS = 995;
const SWORDFISH_PACK = Array.from({ length: 24 }, () => ({ id: SWORDFISH, count: 1 }));
const runsOf = (run: { result: { phases?: { phase: string; runs: number }[] } }, phase: string) =>
    run.result.phases?.find(p => p.phase === phase)?.runs ?? 0;

test(
    'slayer-chaeldar rerolls a long Rockslugs task at Turael instead of fighting it',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3212, z: 9553 },
                skills: {
                    Attack: 99,
                    Strength: 99,
                    Defence: 99,
                    Hitpoints: 99,
                    Prayer: 88,
                    Slayer: 81,
                    Magic: 99,
                },
                inventory: [
                    { id: COINS, count: 3400 },
                    { id: GEM, count: 1 },
                    { id: DRAGON_LONGSWORD, count: 1 },
                    ...SWORDFISH_PACK,
                ],
                equipment: [{ id: DRAMEN_STAFF, count: 1, slot: 3 }],
                varps: { [LOST_CITY]: 6, [PRIEST_IN_PERIL]: 61, [SLAYER_COUNT]: 67, [SLAYER_TARGET]: ROCKSLUGS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['ticks:700']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(runsOf(run, 'reroll'), detail).toBeGreaterThanOrEqual(1);
                // The decision is in the log, with its figures.
                expect(run.stdout, detail).toContain('[slayer-skip] rockslugs x67');
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 4 }),
);
