import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, withFixtureBot } from '../harness';

// A Bronze dragons task of one kill (Chaeldar, weight 11) from the Ardougne dock with an Dragonfire shield (the Duke's) in the pack: the plan sails to
// Brimhaven, pays Saniboch, enters the dungeon and kills a bronze dragon east of the landing. Without the shield the task is rerolled
// (covered by the unit tests: a bare bot died in two kills).
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const LOST_CITY = 147;
const PRIEST_IN_PERIL = 302;
const BRONZE_DRAGONS = 58;
const GEM = 4155;
const DRAMEN_STAFF = 772;
const DRAGON_LONGSWORD = 1305;
const STEEL_AXE = 1353;
const ANTI_DRAGON_SHIELD = 1540;
const SWORDFISH = 373;
const COINS = 995;
const SWORDFISH_PACK = Array.from({ length: 20 }, () => ({ id: SWORDFISH, count: 1 }));

test(
    'slayer-chaeldar kills a bronze dragon in the Brimhaven Dungeon with the Dragonfire shield worn',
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
                    Slayer: 79,
                    Woodcutting: 99,
                },
                inventory: [
                    { id: COINS, count: 1300 },
                    { id: GEM, count: 1 },
                    { id: DRAMEN_STAFF, count: 1 },
                    { id: STEEL_AXE, count: 1 },
                    { id: ANTI_DRAGON_SHIELD, count: 1 },
                    ...SWORDFISH_PACK,
                ],
                equipment: [{ id: DRAGON_LONGSWORD, count: 1, slot: 3 }],
                varps: { [LOST_CITY]: 6, [PRIEST_IN_PERIL]: 61, [SLAYER_COUNT]: 1, [SLAYER_TARGET]: BRONZE_DRAGONS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['ticks:1800']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThanOrEqual(1000);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 10 }),
);
