// The plain logs a `tick3` phase uses, chopped by a plan that works near plain trees (lib/tick3.ts has the knife).
import { AXE } from '@conductor/lib/intents';
import { type Phase, phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import { BEAT_LOGS } from '@conductor/plans/lib/tick3';
import woodcutting from '@conductor/tasks/woodcutting';

/** For a plan that brings its knife, and so has no `get-knife` (lib/tick3.ts). */
export { BEAT_LOG_STOCK } from '@conductor/plans/lib/tick3';

export const hasAxe = (v: PlanView) => v.held(AXE) > 0;

type Area = { x: number; z: number; radius: number; partOf?: string };

/**
 * Chops `count` plain logs in `area` for the knife, when the pack holds none and an axe. `partOf`: the world index's
 * tree spot the area holds only the near part of (test/area-spots.test.ts).
 */
export const beatLogs = (
    spot: Area | ((v: PlanView) => Area),
    when: Predicate = () => true,
    count = BEAT_LOGS,
): Phase => {
    const { partOf, ...area } = typeof spot === 'function' ? ({} as Area) : spot;
    return phase(
        woodcutting,
        typeof spot === 'function'
            ? v => ({ tree: 'tree' as const, onFull: 'stop' as const, area: spot(v) })
            : { tree: 'tree', onFull: 'stop', area },
        {
            name: 'beat-logs',
            when: v =>
                v.inv('Knife') > 0 &&
                v.inv('Logs') === 0 &&
                v.free >= count &&
                hasAxe(v) &&
                v.count('beat-logs-failed') < 2 &&
                when(v),
            until: v => v.inv('Logs') >= count,
            obtains: ['Logs'],
            // A long leg restocks as often as beats cut the logs away; two failed chops in the plan run end that.
            counts: r => (r.status === 'done' ? [] : ['beat-logs-failed']),
            onFail: 'continue',
            leftOut: partOf
                ? [{ site: partOf, reason: 'a few logs only: the trees on the way are enough' }]
                : undefined,
        },
    );
};
