import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, withFixtureBot } from '../harness';

// A Hellhounds task from Falador with 0 Prayer points: the plan prays at the Druids' Circle, walks into the Taverley Dungeon and fights.
// The mainland altar is in no other itest.
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const LOST_CITY = 147;
const PRIEST_IN_PERIL = 302;
const HELLHOUNDS = 31;
const GEM = 4155;
const DRAMEN_STAFF = 772;
const DRAGON_LONGSWORD = 1305;
const DUSTY_KEY = 1590;
const SWORDFISH = 373;
const SWORDFISH_PACK = Array.from({ length: 16 }, () => ({ id: SWORDFISH, count: 1 }));

test(
    'slayer-chaeldar prays before a protected fight when the points are spent',
    async () => {
        await withFixtureBot(
            {
                position: { x: 2946, z: 3370 },
                skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 88, Slayer: 80 },
                current: { Prayer: 0 },
                inventory: [
                    { id: GEM, count: 1 },
                    { id: DRAMEN_STAFF, count: 1 },
                    { id: DUSTY_KEY, count: 1 },
                    ...SWORDFISH_PACK,
                ],
                equipment: [{ id: DRAGON_LONGSWORD, count: 1, slot: 3 }],
                varps: { [LOST_CITY]: 6, [PRIEST_IN_PERIL]: 61, [SLAYER_COUNT]: 30, [SLAYER_TARGET]: HELLHOUNDS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['ticks:1000']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                const runs = (phase: string) =>
                    run.result.phases?.find((p: { phase: string; runs: number }) => p.phase === phase)?.runs ?? 0;
                expect(runs('altar'), detail).toBe(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 8 }),
);
