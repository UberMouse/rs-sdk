import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, withFixtureBot } from '../harness';

// Its own file: the whole of slayer-chaeldar.itest.ts with this test passed the runner's ten-minute file limit.
// The Slayer task varps (server/content/pack/varp.pack) and ids (skill_slayer/configs/slayer.constant).
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const LOST_CITY = 147;
const PRIEST_IN_PERIL = 302;
const GEM = 4155;
const DRAMEN_STAFF = 772;
const RUNE_SCIMITAR = 1333;
const SWORDFISH = 373;
const COINS = 995;
const SWORDFISH_PACK = Array.from({ length: 12 }, () => ({ id: SWORDFISH, count: 1 }));
const runsOf = (run: { result: { phases?: { phase: string; runs: number }[] } }, phase: string) =>
    run.result.phases?.find(p => p.phase === phase)?.runs ?? 0;

// A Kalphite task of one kill (Turael's own kind, so no reroll takes it): the bot carries a Rope and a Shantay pass from the Al Kharid
// bank, passes the desert gate, ropes the tunnel entrance (3227,3108), climbs down into the lair and kills a worker. No other itest
// goes to the desert or the lair.
const ROPE = 954;
const SHANTAY_PASS = 1854;
const KALPHITE = 53;
test(
    'slayer-chaeldar ropes the Kalphite tunnel and kills the lair worker the task asks for',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3270, z: 3167 },
                skills: { Attack: 99, Strength: 80, Defence: 64, Hitpoints: 87, Prayer: 43, Slayer: 64 },
                inventory: [
                    { id: COINS, count: 1000 },
                    { id: GEM, count: 1 },
                    { id: DRAMEN_STAFF, count: 1 },
                    { id: ROPE, count: 1 },
                    { id: SHANTAY_PASS, count: 1 },
                    ...SWORDFISH_PACK,
                ],
                equipment: [
                    { id: 1163, count: 1, slot: 0 },
                    { id: RUNE_SCIMITAR, count: 1, slot: 3 },
                    { id: 1127, count: 1, slot: 4 },
                    { id: 1201, count: 1, slot: 5 },
                    { id: 1079, count: 1, slot: 7 },
                ],
                varps: { [LOST_CITY]: 6, [PRIEST_IN_PERIL]: 61, [SLAYER_COUNT]: 1, [SLAYER_TARGET]: KALPHITE },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['minutes:4']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(runsOf(run, 'rope-kalphite-lair'), detail).toBeGreaterThanOrEqual(1);
                expect(runsOf(run, 'enter-kalphite-lair'), detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 4 }),
);
