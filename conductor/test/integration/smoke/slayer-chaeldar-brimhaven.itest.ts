import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, withFixtureBot } from '../harness';

// A Fire giants task of one kill (Chaeldar, weight 12) from the Ardougne dock: the plan sails to Brimhaven with Captain Barnaby, crosses
// the gangplank, pays Saniboch 875 coins, enters the dungeon (with a Steel axe for the vines), kills a fire giant on the first layer
// and ends the task. The ship, the fee and the vines are in no other itest; library save slayer-brimhaven-fire-giants is the same
// account at Chaeldar with a longer task.
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const LOST_CITY = 147;
const PRIEST_IN_PERIL = 302;
const FIRE_GIANTS = 16;
const GEM = 4155;
const DRAMEN_STAFF = 772;
const DRAGON_LONGSWORD = 1305;
const STEEL_AXE = 1353;
const SWORDFISH = 373;
const COINS = 995;
const SWORDFISH_PACK = Array.from({ length: 16 }, () => ({ id: SWORDFISH, count: 1 }));
const runsOf = (run: { result: { phases?: { phase: string; runs: number }[] } }, phase: string) =>
    run.result.phases?.find(p => p.phase === phase)?.runs ?? 0;

test(
    'slayer-chaeldar sails to Brimhaven, pays Saniboch and kills the fire giant the task asks for',
    async () => {
        await withFixtureBot(
            {
                position: { x: 2679, z: 3275 },
                skills: {
                    Attack: 99,
                    Strength: 99,
                    Defence: 99,
                    Hitpoints: 99,
                    Prayer: 88,
                    Slayer: 71,
                    Woodcutting: 99,
                },
                inventory: [
                    { id: COINS, count: 1100 },
                    { id: GEM, count: 1 },
                    { id: DRAMEN_STAFF, count: 1 },
                    { id: STEEL_AXE, count: 1 },
                    ...SWORDFISH_PACK,
                ],
                equipment: [{ id: DRAGON_LONGSWORD, count: 1, slot: 3 }],
                varps: { [LOST_CITY]: 6, [PRIEST_IN_PERIL]: 61, [SLAYER_COUNT]: 1, [SLAYER_TARGET]: FIRE_GIANTS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['ticks:1500']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(runsOf(run, 'sail-in'), detail).toBeGreaterThanOrEqual(1);
                expect(runsOf(run, 'pay-entry'), detail).toBeGreaterThanOrEqual(1);
                expect(runsOf(run, 'enter-ladder'), detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 10 }),
);
