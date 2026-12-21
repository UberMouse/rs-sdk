// The shadow smoke's route (integration/smoke/shadow.itest.ts): one task leg ended by the first Woodcutting level it
// gains, at the trees the fixture bot stands at.
import { defineRoute } from '@conductor/lib/route';
import woodcutting from '@conductor/tasks/woodcutting';

export const TREES = { x: 3195, z: 3220 };

export default defineRoute({
    name: 'shadow-smoke',
    legs: [
        {
            name: 'chop',
            task: woodcutting,
            params: { tree: 'tree', onFull: 'stop', area: { ...TREES, radius: 12 } },
            until: v => v.level('Woodcutting') >= 2,
        },
    ],
});
