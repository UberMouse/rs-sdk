// The route smoke's kill cases: the chop leg (met by then, so skipped), then a wait leg that outlasts the test,
// which signals it mid-leg, and a leg after it that a killed route must never start.
import { defineRoute } from '@conductor/lib/route';
import wait, { MAX_WAIT_TICKS } from '@conductor/tasks/wait';
import smoke from './smoke';

export default defineRoute({
    name: 'smoke-kill',
    legs: [
        smoke.legs[0]!,
        {
            name: 'wait',
            task: wait,
            params: { ticks: MAX_WAIT_TICKS, handOver: true },
            until: v => v.level('Attack') >= 99,
        },
        { name: 'after', task: wait, params: { ticks: 1 }, until: v => v.level('Strength') >= 99 },
    ],
});
