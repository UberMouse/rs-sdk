import { expect, test } from 'bun:test';
import { connectSdk, disconnectQuietly } from '../../../lib/env';
import { isAttacked } from '../../../lib/interrupts';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Al Kharid mine scorpions (level 14, they attack a bot of combat 28 or less): wiki/places/al-kharid-mine.md.
const SCORPIONS = { x: 3299, z: 3300 };
const LOBSTER = 379;
// Food: without it a scorpion that comes back while the low bot waits out its combat flag fails the run.
const FOOD = Array.from({ length: 5 }, () => ({ id: LOBSTER, count: 1 }));

test(
    'disengage ends a fight it starts in',
    async () => {
        await withFixtureBot(
            { position: SCORPIONS, skills: { Attack: 25, Strength: 25, Hitpoints: 40 }, inventory: FOOD },
            async ({ name, env }) => {
                // The run must start under attack: watch until a scorpion has hit.
                const watcher = await connectSdk(env, 'observe');
                try {
                    await watcher.waitForCondition(isAttacked, 60_000);
                } finally {
                    await disconnectQuietly(watcher);
                }
                const run = await runTask(name, 'disengage', {}, ['minutes:2']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.reason, detail).toStartWith('disengage: out of the fight');
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 2, extraMs: 60_000 }),
);
