// How long and how often the shop task tries: its fail streaks, the silence they need, and the step's time.
import { CLEANUP_CLOSE_WAIT_TICKS } from '../../actions/modal';
import {
    CLOSE_SHOP_WAIT_TICKS,
    OPEN_SHOP_WAIT_TICKS,
    SHOP_DEADLINE_TICKS,
    SURPLUS_WAIT_TICKS,
} from '../../actions/shop';
import { WALK_MAX_TICKS } from '../../actions/walk';
import { failStreak } from '../../lib/streak';
import { TICK_MS } from '../../lib/util';

/**
 * Consecutive failures of one kind before the task fails, each its own streak: failed walks to the
 * shop (not one that ran out of ticks nearer it, timedOutAdvancing); failed closes of a shop left
 * open; trade step runs whose open failed; and trade step runs that ended with a trade cut off,
 * unfinished, by the shop closing under it (or by a sale the inventory did not show), which a
 * finished trade resets.
 */
export const FAIL_LIMIT = 3;
/** Walks to a far shop outlast the engine's default step timeout. */
export const STEP_TIMEOUT_MS = 300_000;
/**
 * One failed open changes nothing the watchdog sees: the open's wait, withShop's close (a late-open
 * wait and a second try), and for a can't-reach the walk to the keeper (walkToKeeper).
 */
const OPEN_SILENT_TICKS = OPEN_SHOP_WAIT_TICKS + 2 * CLEANUP_CLOSE_WAIT_TICKS + 1 + WALK_MAX_TICKS;
export const WALK_FAILS = failStreak({ name: 'walkFails', limit: FAIL_LIMIT, worstTicks: WALK_MAX_TICKS });
export const OPEN_FAILS = failStreak({ name: 'openFails', limit: FAIL_LIMIT, worstTicks: OPEN_SILENT_TICKS });
export const STALE_CLOSE_FAILS = failStreak({
    name: 'staleCloseFails',
    limit: FAIL_LIMIT,
    worstTicks: CLOSE_SHOP_WAIT_TICKS,
});
// A cut-off step run: the open, a trade that ran to its deadline, the close. A ceiling: a trade that runs to its deadline
// with no inventory change fails as a partial fill instead, so a cut-off that counts here is shorter than this.
export const CUT_OFFS = failStreak({
    name: 'cutOffs',
    limit: FAIL_LIMIT,
    worstTicks: OPEN_SHOP_WAIT_TICKS + SHOP_DEADLINE_TICKS + CLOSE_SHOP_WAIT_TICKS,
});
/** The most a plan may ask for: the scarcest items a route cannot do without are back in 1,000. */
export const MAX_PATIENCE_TICKS = 1050;
/** The watchdog outlasts every fail streak, so the task's own reason surfaces and not `stuck`. */
export const SILENT = [
    WALK_FAILS,
    OPEN_FAILS,
    STALE_CLOSE_FAILS,
    CUT_OFFS,
    // the wait for an overfull shelf, then a trade that buys nothing
    OPEN_SHOP_WAIT_TICKS + SURPLUS_WAIT_TICKS + SHOP_DEADLINE_TICKS + CLOSE_SHOP_WAIT_TICKS,
    // the wait for a sold-out one
    OPEN_SHOP_WAIT_TICKS + MAX_PATIENCE_TICKS + SHOP_DEADLINE_TICKS + CLOSE_SHOP_WAIT_TICKS,
];
/**
 * The trade step starts no further trade once it has run this long, half its tick budget, and runs
 * again for the rest (closing and reopening the shop; the resume state is in memory). One trade can
 * take SHOP_DEADLINE_TICKS and more, so a long list of them would otherwise overrun the step.
 */
export const TRADE_STEP_YIELD_TICKS = Math.floor(Math.ceil(STEP_TIMEOUT_MS / TICK_MS) / 2);
