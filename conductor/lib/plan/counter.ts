// The waits at a shop's counter, while the route may sit a sold-out shelf out with the bot logged out (lib/restock.ts).
import shop from '../../tasks/shop';
import { COUNTER_TICKS } from '../restock';
import type { Phase } from '../plan';
import { ask, type PlanRun } from './run';
import { viewOf } from './view';

/** PlanDef.mayLogOut as the world is now. */
export const mayLogOut = (run: PlanRun): boolean => {
    const { mayLogOut: may } = run.def;
    return !may || ask(null, 'mayLogOut', () => may(viewOf(run, run.seen ?? run.first)));
};

/**
 * A shop phase's params with its patience held to COUNTER_TICKS, and to none once this plan run has waited for the phase:
 * each process begins anew, so every login would play the whole of it.
 */
export function atCounter(run: PlanRun, phase: Phase, params: unknown): unknown {
    if (phase.task.name !== shop.name || !run.opts.waitsOut || !mayLogOut(run)) return params;
    const { patience = COUNTER_TICKS } = (params ?? {}) as { patience?: number };
    return {
        ...(params as object),
        patience: run.soldOut.get(phase.name)?.length ? 0 : Math.min(patience, COUNTER_TICKS),
    };
}
