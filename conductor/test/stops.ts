// Stop-condition and world builders shared by the task tests.
import type { StopCondition } from '../lib/stop';
import { fakePaths } from './paths';
import { simulate } from './simulate';
import type { World } from './world';

type SimTask = Parameters<typeof simulate>[0];

/** `xp(n)` stops at `n` xp in `skill`. */
export const xpStop =
    (skill: string) =>
    (amount: number): StopCondition[] => [{ kind: 'xp', skill, amount }];

/** The level-up dialog the engine must click through. */
export const levelUp = (w: World) => w.dialog({ options: ['Click here to continue'] });

/** No route anywhere: every path fails with "no path". */
export const noRoute = fakePaths(() => ({ success: false, waypoints: [], error: 'no path' }));

/** `refusal(w, params)`: the reason `task`'s preflight refuses `params` on `w` with (default `defaultParams`). World first, params second. */
export const refusalReason =
    (task: SimTask, defaultParams: object) =>
    async (w: World, params: object = defaultParams) =>
        (await simulate(task, { params, timeline: w.series(1) })).result.reason;

/** `refusal(params, w)`: the whole result of `task` on `w` (default `defaultWorld`, required when none). Params first, world second. */
export function refusalResult(task: SimTask, defaultWorld?: World) {
    return async (params: unknown, w?: World) => {
        const world = w ?? defaultWorld;
        if (!world) throw new Error('refusalResult: no world given and no default world');
        return (await simulate(task, { params, timeline: world.series(1) })).result;
    };
}
