// A plan that fails at its start by design: it needs an item the route smoke's bot never holds (plan-needs).
import { definePlan, phase } from '@conductor/lib/plan';
import wait from '@conductor/tasks/wait';

export default definePlan({
    name: 'needs-missing',
    phases: [phase(wait, { ticks: 1 })],
    needs: [{ item: 'Dragon longsword' }],
});
