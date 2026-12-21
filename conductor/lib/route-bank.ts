// The route's one bank open (conductor/docs/route-runner-design.md, `--route` step 2): when a pending leg's predicates
// read the bank, the `bank` task runs once before selection, depositing nothing, and the route takes the bank as seen
// open from then on (RouteDeps.bank). The task run itself is the caller's (run-task.ts: a live run; a test: simulate).
import type { BotWorldState } from '../../sdk/types';
import { bankMemory } from './bank-memory';
import { RESUME, type RouteResult } from './route';
import type { StopCondition } from './stop';
import type { TaskResult, TaskStatus } from './task';
import { type TickRate, tickRateFields } from './tick-rate';

/** The `bank` task's params for an open that moves nothing: every item name in the pack is kept, so none is deposited. */
export const bankOpenParams = (s: BotWorldState | null): { depositAllExcept: string[] } => ({
    depositAllExcept: [...new Set((s?.inventory ?? []).map(i => i.name))],
});

export type RouteBankOpen =
    | { bank: ReadonlyMap<string, number>; result: TaskResult }
    | { status: TaskStatus; reason: string; result: TaskResult };

/**
 * Opens the bank once and reads it: `run` runs the `bank` task with `params` and `stops`, handing `observe` every state
 * it reads. A run that ends without the bank seen open (refused, failed, cut by a stop) is the reason the route stops.
 */
export async function openRouteBank(o: {
    state(): BotWorldState | null;
    /** The route's `--until` ticks: the bank trip counts against it. */
    stops: StopCondition[];
    run(params: unknown, stops: StopCondition[], observe: (s: BotWorldState) => void): Promise<TaskResult>;
}): Promise<RouteBankOpen> {
    const memory = bankMemory();
    const result = await o.run(
        bankOpenParams(o.state()),
        o.stops.filter(c => c.kind === 'ticks'),
        s => void memory.observe(s),
    );
    const bank = memory.counts();
    if (result.status === 'done' && bank) return { bank, result };
    return {
        status: result.status === 'done' ? 'failed' : result.status,
        reason: `bank open: ${result.status === 'done' ? 'the bank was never seen open' : result.reason}`,
        result,
    };
}

/** The route RESULT of a route stopped by its bank open: no leg ran. */
export function bankOpenStopped(
    route: string,
    bot: string,
    open: { status: TaskStatus; reason: string },
    rate?: TickRate,
): RouteResult {
    return {
        task: `route:${route}`,
        status: open.status,
        bot,
        ...tickRateFields(rate),
        stop: { kind: open.status === 'stuck' ? 'stuck' : 'failed', leg: null, reason: open.reason, resume: RESUME },
        legs: [],
        ticks: 0,
        idleTicksBetweenLegs: 0,
        watchdog: [],
    };
}
