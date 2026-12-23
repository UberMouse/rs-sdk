import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, withFixtureBot } from '../harness';

// The Paladins' room of East Ardougne castle, first floor (plans/magic-paladins.ts HALL).
const HALL = { x: 2585, z: 3289, level: 1 };
const STAFF_OF_AIR = 1381;
const FIRE_RUNE = 554;
const CHAOS_RUNE = 562;
const SALMON = 329;

test(
    'magic-paladins steals the Chaos runes it lacks, casts them and ends at 66 with all of it banked',
    async () => {
        await withFixtureBot(
            {
                position: HALL,
                skills: { Attack: 80, Strength: 80, Hitpoints: 40, Prayer: 47, Thieving: 99, Magic: 65 },
                // 65 to 66 takes about 12 bolts: four are held, so the rest come out of pockets
                inventory: [
                    { id: STAFF_OF_AIR, count: 1 },
                    { id: FIRE_RUNE, count: 100 },
                    { id: CHAOS_RUNE, count: 4 },
                    ...Array.from({ length: 12 }, () => ({ id: SALMON, count: 1 })),
                ],
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/magic-paladins.ts', ['minutes:6']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.reason, detail).toContain('plan until met');
                const phases = (run.result.phases as { phase: string }[]).map(p => p.phase);
                expect(phases, detail).toContain('steal');
                expect(phases, detail).toContain('fire-bolt-staff-air');
                expect(phases, detail).toContain('end-bank');
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 6 }),
);
