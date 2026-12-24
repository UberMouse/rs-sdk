// The cycle of a task that works at a station (a wheel, an oven, a furnace, a fountain): find it in view, walk up to it
// when it is further off than the client's own pathing goes, run one op on it. Each step has the ticks for the walk and
// the op, and the longest attempt that changes nothing sizes its fail streaks.
import { shortestNameMatch } from '../../sdk/action-quantity';
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import { WALK_MAX_TICKS, walkTo } from '../actions/walk';
import type { Op } from '../core/op';
import { stepBudgetTicks, type TaskContext } from './task';

/** Within this many tiles the client's own pathing reaches a station; further, the task walks first. */
export const STATION_REACH = 2;
/** Ticks a missing station is waited for before the miss counts as a failure (the loc list can lose it for a tick). */
export const STATION_WAIT_TICKS = 3;

/** The longest walk to a station: walkTo caps itself to the step's budget less the op after it (`walkUpTo`'s `opTicks`). */
export const stationWalkTicks = (stepTimeoutMs: number, opTicks: number): number =>
    Math.min(WALK_MAX_TICKS, stepBudgetTicks(stepTimeoutMs) - opTicks);

/** The shortest-named match in view, a reachable one first; null when only unreachable ones match. */
export function reachableStation(state: BotWorldState, name: RegExp): NearbyLoc | null {
    const match = shortestNameMatch(state.nearbyLocs, name);
    return match?.reachable === false ? null : match;
}

/**
 * Walks within `reach` of a station further away, leaving the step `opTicks` for the op after it; the walk's failure
 * message, or null. A station in view says its floor; one without is on the floor `walkTo` takes.
 */
export function* walkUpTo(
    ctx: TaskContext<unknown, object>,
    station: { x: number; z: number; level?: number },
    opTicks: number,
    reach = STATION_REACH,
): Op<string | null> {
    if (ctx.distanceTo(station.x, station.z) <= reach) return null;
    const w = yield* walkTo(ctx, station.x, station.z, reach, { level: station.level, reserveTicks: opTicks });
    return w.ok ? null : w.message;
}
