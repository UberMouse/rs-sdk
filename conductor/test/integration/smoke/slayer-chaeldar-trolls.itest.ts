import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, withFixtureBot } from '../harness';

// A Trolls task of three kills (Chaeldar, weight 11) from the Catherby bank: the plan takes fish, walks to Death Plateau's south-east
// corner (the Thrower Trolls stand 9+ tiles north of its edge) and kills the Mountain Trolls there. No other itest fights on the plateau.
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const LOST_CITY = 147;
const PRIEST_IN_PERIL = 302;
const TROLLS = 18;
const GEM = 4155;
const DRAMEN_STAFF = 772;
const DRAGON_LONGSWORD = 1305;
const SWORDFISH = 373;
const COINS = 995;

// Skipped while the Chaeldar plan rerolls trolls (plans/slayer-chaeldar.ts).
test.skip(
    'slayer-chaeldar fights the Mountain Trolls of Death Plateau for a Trolls task',
    async () => {
        await withFixtureBot(
            {
                position: { x: 2809, z: 3441 },
                skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 97, Slayer: 79 },
                inventory: [
                    { id: COINS, count: 1000 },
                    { id: GEM, count: 1 },
                    { id: DRAMEN_STAFF, count: 1 },
                ],
                equipment: [{ id: DRAGON_LONGSWORD, count: 1, slot: 3 }],
                bank: [{ id: SWORDFISH, count: 100 }],
                varps: { [LOST_CITY]: 6, [PRIEST_IN_PERIL]: 61, [SLAYER_COUNT]: 3, [SLAYER_TARGET]: TROLLS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['ticks:1500']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(1500);
                expect(
                    run.result.phases?.find((p: { phase: string; runs: number }) => p.phase === 'fight-sparse')?.runs ??
                        0,
                    detail,
                ).toBeGreaterThanOrEqual(1);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 8 }),
);
