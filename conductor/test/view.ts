// What a hand-made plan view knows of the runs before it.
import type { PhaseSummary } from '../lib/plan';

/** A phase's summary after `done` runs that ended done and `failed` that did not. */
export const ended = (done: number, failed = 0): Pick<PhaseSummary, 'runs' | 'statuses'> => ({
    runs: done + failed,
    statuses: { ...(done && { done }), ...(failed && { failed }) },
});
