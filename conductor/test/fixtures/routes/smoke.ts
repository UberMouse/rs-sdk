// The route smoke's route (integration/smoke/route.itest.ts): two task legs, each ended by the first level it
// gains, then a leg whose plan fails at its start by design. The draft path is relative to the repo root, the
// CLI's working directory in the smoke.
import { defineRoute } from '@conductor/lib/route';
import firemaking from '@conductor/tasks/firemaking';
import woodcutting from '@conductor/tasks/woodcutting';

export const TREES = { x: 3195, z: 3220 };

export default defineRoute({
    name: 'smoke-route',
    legs: [
        {
            name: 'chop',
            task: woodcutting,
            params: { tree: 'tree', onFull: 'stop', area: { ...TREES, radius: 12 } },
            until: v => v.level('Woodcutting') >= 2,
        },
        {
            name: 'burn',
            task: firemaking,
            params: { logs: 'Logs', area: { x: 3230, z: 3240, radius: 6 } },
            until: v => v.level('Firemaking') >= 2,
        },
        {
            name: 'fail',
            draft: 'conductor/test/fixtures/plans/needs-missing.ts',
            until: v => v.level('Woodcutting') >= 99,
        },
    ],
});
