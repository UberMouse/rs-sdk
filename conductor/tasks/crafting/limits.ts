// How long the crafting task's steps take: what its fail streaks and walks are sized by.
import {
    FIRE_WAIT_TICKS,
    SHAPE_CLOSE_TICKS,
    SHAPE_MAKE_TICKS,
    SHAPE_MENU_TICKS,
    SOFTEN_WAIT_TICKS,
} from '../../actions/pottery';
import { stationWalkTicks } from '../../lib/station';

export const FAIL_LIMIT = 4;
export const STEP_TIMEOUT_MS = 90_000;
const CLOSE_MAX_TICKS = SHAPE_CLOSE_TICKS + 1;
/** The longest shape op: a stale menu closed, the menu wait, the make wait, and the close on a bailout (a bailout never waits for the make, so this over-counts). */
const SHAPE_MAX_TICKS = 2 * CLOSE_MAX_TICKS + SHAPE_MENU_TICKS + SHAPE_MAKE_TICKS;
/** The longest op after a walk to a station: what the walk leaves of the step (its reserveTicks). */
export const OP_MAX_TICKS = Math.max(SHAPE_MAX_TICKS, FIRE_WAIT_TICKS, SOFTEN_WAIT_TICKS);
export const STATION_WALK_TICKS = stationWalkTicks(STEP_TIMEOUT_MS, OP_MAX_TICKS);
/** The longest attempt that changes nothing the watchdog sees: a walk that never moves the bot, then the op. */
export const ATTEMPT_SILENT_TICKS = STATION_WALK_TICKS + OP_MAX_TICKS;
