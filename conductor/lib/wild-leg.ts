// Which legs of a route go to the Wilderness, by their plans' own phases, not by a list: the engine lets no run in without
// the leave its task's params give (TaskDef.allowWilderness), so a plan that goes there says so in one of its phases.
import type { Phase, PlanDef, PlanView } from './plan';
import type { Tile } from './connectors';
import { isInWilderness } from './wilderness';

/** Whether the phase may go in. A walk out of it (a destination outside) is no visit. */
function goesIn({ task, params }: Phase, v: PlanView): boolean {
    if (!task.allowWilderness) return false;
    let given: unknown;
    try {
        given = typeof params === 'function' ? (params as (v: PlanView) => unknown)(v) : params;
    } catch {
        // params that can't be worked out from here: taken as going in, the side that costs no gear
        return true;
    }
    const parsed = task.params.safeParse(given);
    if (!parsed.success) return true;
    if (task.allowWilderness(parsed.data) !== true) return false;
    const { to } = parsed.data as { to?: Partial<Tile> };
    return to?.x === undefined || to.z === undefined || isInWilderness(to.level ?? 0, to.x, to.z);
}

export const goesWild = (plan: PlanDef, v: PlanView): boolean => plan.phases.some(p => goesIn(p, v));
