// The route smoke's kill case: the chop leg (met by then, so skipped), then a wait leg that outlasts the test,
// which SIGTERMs it mid-leg.
import { defineRoute } from '@conductor/lib/route';
import wait, { MAX_WAIT_TICKS } from '@conductor/tasks/wait';
import smoke from './smoke';

export default defineRoute({
    name: 'smoke-kill',
    legs: [
        smoke.legs[0]!,
        { name: 'wait', task: wait, params: { ticks: MAX_WAIT_TICKS }, until: v => v.level('Attack') >= 99 },
    ],
});
