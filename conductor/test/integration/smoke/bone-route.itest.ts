import { expect, test } from 'bun:test';
import { ROUTE } from '../../../plans/bone-yard-prayer';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// The Wilderness Bone Yard, the ground spawns of the plan bone-yard-prayer: no other itest works there.
const START = { x: 3226, z: 3745 };

test(
    'bone-route buries spawn bones at the Bone Yard and leaves the Wilderness',
    async () => {
        await withFixtureBot(
            { position: START, skills: { Defence: 70, Hitpoints: 70 } },
            async ({ name }) => {
                const run = await runTask(name, 'bone-route', { route: ROUTE, leaveTo: { x: 3226, z: 3515 } }, [
                    'ticks:450', // 300 of them with every tile unproven
                ]);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.xpGained.Prayer, detail).toBeGreaterThan(500);
                expect(run.result.finalPos?.z, detail).toBeLessThan(3520);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 6 }),
);
