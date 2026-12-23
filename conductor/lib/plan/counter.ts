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
 * A shop phase's params with the patience its counter still gets. A phase of this plan run that went short at a counter
 * waits no second time there, whatever its retries: the shelf had its chance. While the leg has logged-out waits left it is COUNTER_TICKS at
 * most, as each process begins anew. Not where the plan may not be logged out: its own waits are all it has.
 */
export function atCounter(run: PlanRun, phase: Phase, params: unknown): unknown {
    if (phase.task.name !== shop.name || !mayLogOut(run)) return params;
    const { npc, at } = (params ?? {}) as { npc?: string; at?: object };
    const counter = JSON.stringify([npc, at]);
    const waited = !!run.soldOut.get(phase.name)?.length && run.counters.get(phase.name) === counter;
    run.counters.set(phase.name, counter);
    if (!waited && !run.opts.waitsOut) return params;
    const { patience = COUNTER_TICKS } = (params ?? {}) as { patience?: number };
    return { ...(params as object), patience: waited ? 0 : Math.min(patience, COUNTER_TICKS) };
}
