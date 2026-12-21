import { resolve } from 'node:path';
import { expect, test } from 'bun:test';
import { StateDecoder, readRecording, recordingFile } from '../../../core/drivers/recording';
import { REPO_ROOT } from '../../../lib/env';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Inside the Lumbridge chicken coop, the verified spot in the combat task description.
const COOP = { x: 3231, z: 3295 };
const AREA = { x: COOP.x, z: COOP.z, radius: 8 };
const MELEE = 14;

/** The prayer points in the first and the last state a run recorded, and the ticks Protect from Melee was on. */
function prayerTrace(logFile: string) {
    const decoder = new StateDecoder();
    let first: number | undefined;
    let last: number | undefined;
    const onTicks = new Set<number>();
    for (const rec of readRecording(recordingFile(resolve(REPO_ROOT, logFile))).records) {
        if (rec.k !== 'p') continue;
        const s = decoder.decode(rec.d, rec.x);
        first ??= s.prayers.prayerPoints;
        last = s.prayers.prayerPoints;
        if (s.prayers.activePrayers[MELEE]) onTicks.add(s.tick);
    }
    return { first, last, onTicks: onTicks.size };
}

test(
    'combat flick holds Protect from Melee up through a fight without draining prayer points',
    async () => {
        await withFixtureBot(
            { position: COOP, skills: { Prayer: 70, Attack: 80, Strength: 80, Defence: 80, Hitpoints: 80 } },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'combat',
                    {
                        target: 'Chicken',
                        skill: 'Attack',
                        area: AREA,
                        kills: 6,
                        prayers: ['Protect from Melee'],
                        flick: 'Protect from Melee',
                    },
                    ['minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.stepRuns['interrupt:prayer-flick'] ?? 0, detail).toBeGreaterThan(5);
                // Dozens of 5-tick drain periods of fighting: unflicked it costs about a point per 5 ticks. The flick pauses under an open
                // dialog (a level-up), so a point or two may go; high skills keep level-ups away.
                const trace = prayerTrace(run.result.logFile);
                expect(trace.onTicks, detail).toBeGreaterThan(30);
                expect(trace.first! - trace.last!, detail).toBeLessThanOrEqual(2);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

test(
    'combat flick holds a protection prayer and Ultimate Strength together without draining prayer points',
    async () => {
        await withFixtureBot(
            { position: COOP, skills: { Prayer: 70, Attack: 80, Strength: 80, Defence: 80, Hitpoints: 80 } },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'combat',
                    {
                        target: 'Chicken',
                        skill: 'Strength',
                        area: AREA,
                        kills: 6,
                        prayers: ['Protect from Melee', 'Ultimate Strength'],
                        flick: 'Protect from Melee',
                    },
                    ['minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                const trace = prayerTrace(run.result.logFile);
                expect(trace.onTicks, detail).toBeGreaterThan(30);
                // Two prayers drain two points a period unflicked; a level-up dialog may pause the flick once.
                expect(trace.first! - trace.last!, detail).toBeLessThanOrEqual(4);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);
