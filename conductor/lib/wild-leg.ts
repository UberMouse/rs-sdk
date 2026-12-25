// Which legs of a route go to the Wilderness, by the places their plans' own phases name, not by a list: the engine lets no
// run in without the leave its task's params give (TaskDef.allowWilderness), and a phase that goes there names where.
import type { Phase, PlanDef, PlanView } from './plan';
import type { Leg, LegSpec } from './route';
import { isInWilderness } from './wilderness';
import { WAY_OUT_PREP_NAME } from './purse';

/** Whether any tile named anywhere in `value` is in the Wilderness. */
function namesWild(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    const { x, z, level } = value as { x?: unknown; z?: unknown; level?: unknown };
    if (typeof x === 'number' && typeof z === 'number')
        return isInWilderness(typeof level === 'number' ? level : 0, x, z);
    return Object.values(value).some(namesWild);
}

function goesIn({ task, params }: Phase, v: PlanView): boolean {
    if (!task.allowWilderness) return false;
    let given: unknown;
    try {
        // asked as at the plan's start: a route's view knows no phase, and throws on `runs('fetch')` (fm-wc-99)
        const atStart = { ...v, runs: () => 0, timesDone: () => 0, lastDone: () => false, lastFailed: () => false };
        given = typeof params === 'function' ? (params as (v: PlanView) => unknown)(atStart) : params;
    } catch {
        // worked out only from a state of its own leg (slayer's spot). Not taken as going in: a plan that goes there
        // names the place in other phases too, and the leg would else be held for nothing.
        return false;
    }
    const parsed = task.params.safeParse(given);
    // a task's own word that these params stay out (`leave`, a way out)
    if (!parsed.success || task.allowWilderness(parsed.data) !== true) return false;
    const { escape, course } = parsed.data as { escape?: boolean; course?: string };
    // Outside `way-out`, an `escape` in there is the magic door that lands the bot in the Wilderness (lost-city, dagger-staff):
    // neither tile it names is in there.
    return !!escape || course === 'wilderness' || namesWild(parsed.data);
}

export const goesWild = (plan: PlanDef, v: PlanView): boolean =>
    // the way out of it, which most legs have as a prep
    plan.name !== WAY_OUT_PREP_NAME && plan.phases.some(p => goesIn(p, v));

/** Whether the leg or one of its preps goes there: `planOf` is undefined for a plan the route never loaded. */
export const legGoesWild = (leg: Leg, planOf: (spec: LegSpec) => PlanDef | undefined, v: PlanView): boolean =>
    [...(leg.prep ?? []), leg].some(spec => {
        const plan = planOf(spec);
        return !!plan && goesWild(plan, v);
    });
