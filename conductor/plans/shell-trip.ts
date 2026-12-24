// Every pie shell burnt at Falador (about one run in a hundred): over to Yanille for more, the one place with a shop for the
// dishes, and back as plans/back-east.ts goes.
import { definePlan } from '@conductor/lib/plan';
import backEast, { ashore, FRENITA, shells } from '@conductor/plans/back-east';
import { flee } from '@conductor/plans/lib/phases';
import { inEast } from '@conductor/plans/lib/sail';
import { sailWest } from '@conductor/plans/lib/sail-west';

export default definePlan({
    ...backEast,
    name: 'shell-trip',
    description: 'From Port Sarim to Yanille for new pie shells and back',
    until: v => shells(v) > 0 && inEast(v) && v.floor === 0,
    phases: [
        ...sailWest(v => shells(v) === 0),
        flee(
            'to-frenita',
            { ...FRENITA, level: 0 },
            v => shells(v) === 0 && ashore(v),
            { onFail: 'retry', maxFails: 3 },
            { tolerance: 4 },
        ),
        ...backEast.phases,
    ],
});
