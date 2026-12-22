import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// The Entrana seaweed patch (2803-2810, 3380-3388): nothing else in the suite uses the island.
const PIPE = 1785;
const BUCKET = 1925;
const BUCKETS = 8;
/** Molten glass 20 XP and an unpowered orb 52.5 XP, times the local server's 25x rate, eight a lap. */
const LAP_XP = 8 * (20 + 52.5) * 25;

test(
    'crafting glass runs one Entrana lap: seaweed, soda ash, sand, glass and orbs',
    async () => {
        await withFixtureBot(
            {
                position: { x: 2807, z: 3383 },
                skills: { Crafting: 46, Hitpoints: 99 },
                inventory: [
                    { id: PIPE, count: 1 },
                    ...Array.from({ length: BUCKETS }, () => ({ id: BUCKET, count: 1 })),
                ],
            },
            async ({ name }) => {
                const run = await runTask(name, 'crafting', { method: 'glass', laps: 1 }, ['minutes:3']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.reason, detail).toContain('1 laps');
                expect(run.result.xpGained.Crafting, detail).toBeGreaterThanOrEqual(LAP_XP);
                // Glass blown and orbs dropped: the pack is the pipe and the buckets again.
                expect(run.result.inventoryDelta, detail).toEqual({});
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);
