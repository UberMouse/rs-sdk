// A plan that waits longer than any test: run-task.test.ts ends it from outside.
import { definePlan } from '@conductor/lib/plan';
import wait, { MAX_WAIT_TICKS } from '@conductor/tasks/wait';

export default definePlan({
    name: 'wait-plan',
    phases: [{ name: 'wait', task: wait, params: { ticks: MAX_WAIT_TICKS } }],
    until: v => v.level('Attack') >= 99,
});
