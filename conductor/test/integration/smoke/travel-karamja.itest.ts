import { expect, test } from 'bun:test';
import { Items } from '../../../../sdk/test/utils/save-generator';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Musa Point (the Karamja dock) and the nature altar ruins south-west of Brimhaven. The route runs west round
// Brimhaven, where one waypoint leg is a 37-tile diagonal: the client cannot route a walk past its scene, so the
// walker sends such a leg in hops that end inside the scene.
const MUSA_POINT = { x: 2914, z: 3176 };
const NATURE_RUINS = { x: 2869, z: 3019 };
const TOLERANCE = 4;

const within = (p: { x: number; z: number }, to: { x: number; z: number }) =>
    Math.max(Math.abs(p.x - to.x), Math.abs(p.z - to.z)) <= TOLERANCE;

test(
    'travel walks Musa Point to the nature altar ruins and back',
    async () => {
        // Combat 50+ keeps the Karamja wolves and spiders on the way from attacking.
        await withFixtureBot(
            {
                position: MUSA_POINT,
                skills: { Attack: 40, Strength: 40, Defence: 40, Hitpoints: 50 },
                inventory: Array.from({ length: 4 }, () => ({ id: Items.SHRIMPS, count: 1 })),
            },
            async ({ name }) => {
                const there = await runTask(name, 'travel', { to: NATURE_RUINS, tolerance: TOLERANCE }, ['minutes:5']);
                const detail = `${JSON.stringify(there.result)}\n${there.stderr}`;
                expect(there.result.status, detail).toBe('done');
                expect(within(there.result.finalPos!, NATURE_RUINS), detail).toBe(true);
                const back = await runTask(name, 'travel', { to: MUSA_POINT, tolerance: TOLERANCE }, ['minutes:5']);
                const backDetail = `${JSON.stringify(back.result)}\n${back.stderr}`;
                expect(back.result.status, backDetail).toBe('done');
                expect(within(back.result.finalPos!, MUSA_POINT), backDetail).toBe(true);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 10 }),
);
