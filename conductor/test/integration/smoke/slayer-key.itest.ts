import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, withFixtureBot } from '../harness';

// The Dusty key errand of slayer-chaeldar (lib/slayer/phases.ts keyPhases): a file of its own, as the Jailer fight and the
// walks take most of the file budget.
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const BLUE_DRAGONS = 25;
const PRIEST_IN_PERIL = 302;
// Lost City done (varp zanaris = 6): without it Chaeldar's plan starts nothing.
const LOST_CITY = 147;
const DRAMEN_STAFF = 772;
const GEM = 4155;
const SALMON = 329;
const TROUT = 333;
const FISH = Array.from({ length: 10 }, (_, i) => ({ id: i % 2 ? SALMON : TROUT, count: 1 }));

test(
    'slayer-chaeldar fetches the Dusty key for a blue dragon task: the Jailer, the cell door, Velrak',
    async () => {
        // The library save slayer-bluedragon-nokey: combat ~81, the rune set worn, Priest in Peril done, no Dusty key; with Lost City and the staff.
        await withFixtureBot(
            {
                position: { x: 3094, z: 3492 },
                skills: { Attack: 83, Strength: 83, Defence: 50, Hitpoints: 60, Slayer: 1 },
                inventory: [{ id: GEM, count: 1 }, { id: DRAMEN_STAFF, count: 1 }, ...FISH],
                equipment: [
                    { id: 1163, count: 1, slot: 0 },
                    { id: 1333, count: 1, slot: 3 },
                    { id: 1127, count: 1, slot: 4 },
                    { id: 1201, count: 1, slot: 5 },
                    { id: 1079, count: 1, slot: 7 },
                ],
                varps: { [LOST_CITY]: 6, [PRIEST_IN_PERIL]: 61, [SLAYER_COUNT]: 2, [SLAYER_TARGET]: BLUE_DRAGONS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['minutes:9']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                const runs = (phase: string) =>
                    run.result.phases?.find((p: { phase: string }) => p.phase === phase)?.runs ?? 0;
                expect(runs('key-jailer'), detail).toBeGreaterThanOrEqual(1);
                expect(runs('key-cell'), detail).toBeGreaterThanOrEqual(1);
                expect(runs('key-velrak'), detail).toBeGreaterThanOrEqual(1);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 9 }),
);
