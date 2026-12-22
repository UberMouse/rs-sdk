import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Mort Myre east of the grotto island (sixteen ghast spawns within 12 tiles of the centre), Nature Spirit done
// (varp 307 = 110, Priest in Peril 302 = 61). The pouch starts empty, so the run refills before it hunts.
const START = { x: 3458, z: 3384 };

test(
    'ghasts task fills the pouch, kills a ghast for Prayer XP and walks out of the swamp',
    async () => {
        await withFixtureBot(
            {
                position: START,
                skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 47, Agility: 99 },
                inventory: [
                    // Silver sickle(b) and an empty Druid pouch: the save generator names neither.
                    { id: 2963, count: 1 },
                    { id: 2957, count: 1 },
                ],
                equipment: [{ id: 1305, count: 1, slot: 3 }],
                varps: { 307: 110, 302: 61, 107: 5 },
            },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'ghasts',
                    { area: { x: 3462, z: 3382, radius: 18 }, bloom: { x: 3406, z: 3390 }, charges: 9 },
                    ['xp:Prayer:750', 'minutes:4'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.xpGained.Prayer, detail).toBeGreaterThanOrEqual(750);
                expect(run.result.finalPos?.z, detail).toBeGreaterThan(3457);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 4 }),
);

test(
    'ghasts task wields a bow, shoots a ghast and picks its arrows up again',
    async () => {
        await withFixtureBot(
            {
                position: START,
                skills: { Ranged: 99, Defence: 99, Hitpoints: 99, Prayer: 47, Agility: 99 },
                inventory: [
                    { id: 2963, count: 1 },
                    { id: 2957, count: 1 },
                    // Magic shortbow and Steel arrows.
                    { id: 861, count: 1 },
                    { id: 886, count: 200 },
                ],
                varps: { 307: 110, 302: 61, 107: 5 },
            },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'ghasts',
                    {
                        area: { x: 3462, z: 3382, radius: 18 },
                        bloom: { x: 3406, z: 3390 },
                        charges: 9,
                        skill: 'Ranged',
                        weapon: 'Magic shortbow',
                        ammo: 'Steel arrow',
                    },
                    ['xp:Prayer:1500', 'minutes:4'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.xpGained.Prayer, detail).toBeGreaterThanOrEqual(750);
                expect(run.result.xpGained.Ranged, detail).toBeGreaterThan(0);
                // Picked arrows lie in the pack: the quiver was filled once, from the pack.
                expect(run.result.inventoryDelta['Steel arrow'], detail).toBeGreaterThan(-200);
                expect(run.result.finalPos?.z, detail).toBeGreaterThan(3457);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 4 }),
);
