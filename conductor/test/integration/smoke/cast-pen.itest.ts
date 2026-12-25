import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Port Sarim jail, on the corridor's side of the bars: its prisoners are cast at and never get at the bot.
const CORRIDOR = { x: 3012, z: 3191 };
const AIR = 556;
const MIND = 558;
const FIRE = 554;

test(
    'cast-pen trains Magic through the jail bars and takes no damage',
    async () => {
        await withFixtureBot(
            {
                position: CORRIDOR,
                skills: { Magic: 13, Hitpoints: 10 },
                inventory: [
                    { id: AIR, count: 100 },
                    { id: MIND, count: 50 },
                    { id: FIRE, count: 150 },
                ],
            },
            async ({ name }) => {
                const params = {
                    targets: ['Black Knight', 'Pirate', 'Thief', 'Mugger'],
                    area: { x: 3016, z: 3188, radius: 9 },
                    level: 15,
                };
                const run = await runTask(name, 'cast-pen', params, ['minutes:2']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.xpGained.Magic, detail).toBeGreaterThan(0);
                expect(run.result.hp.current, detail).toBeGreaterThanOrEqual(10);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 2 }),
);

test(
    'cast-pen weaves an alch into each spell',
    async () => {
        await withFixtureBot(
            {
                position: CORRIDOR,
                skills: { Magic: 60, Hitpoints: 30 },
                inventory: [
                    { id: AIR, count: 200 },
                    { id: FIRE, count: 300 },
                    { id: 562, count: 20 },
                    { id: 561, count: 20 },
                    { id: MIND, count: 20 },
                ],
            },
            async ({ name }) => {
                const params = {
                    targets: ['Black Knight', 'Pirate', 'Thief', 'Mugger'],
                    area: { x: 3016, z: 3188, radius: 9 },
                    level: 99,
                    spells: ['Fire Bolt'],
                    alch: ['Mind rune'],
                };
                const run = await runTask(name, 'cast-pen', params, ['ticks:60']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.inventoryDelta['Mind rune'], detail).toBeLessThanOrEqual(-5);
                expect(run.result.inventoryDelta['Chaos rune'], detail).toBeLessThanOrEqual(-5);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 1 }),
);
