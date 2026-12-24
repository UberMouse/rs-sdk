// A shelf the plan cannot go on without, found empty: it stays by the counter and asks again, for an hour of game time, so that
// others buying there cost ticks and do not end the plan. The first visit has waited its own patience already.
import { phase, type Phase, type PlanView } from '@conductor/lib/plan';
import wait from '@conductor/tasks/wait';

const TICKS = 100;
/** `onFail` and `maxFails` for the shop phase itself. */
export const ASKS_AGAIN = { onFail: 'continue', maxFails: 60 } as const;
/** After a visit of `shop` that brought too little. Put before the shop phase; the plan's `progress` counts `v.runs(shop)`. */
export const refill = (shop: string): Phase =>
    phase(
        wait,
        { ticks: TICKS },
        { name: `${shop}-refill`, when: v => v.last?.phase === shop && v.last.status !== 'done' },
    );
/** For `progress`: a visit more is no standstill. */
export const visits = (v: PlanView, ...shops: string[]) => shops.map(s => v.runs(s)).join();
