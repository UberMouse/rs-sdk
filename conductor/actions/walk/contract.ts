// What a walk is asked and what it answers: its options, its results and its tick budget.
import type { BotWorldState } from '../../../sdk/types';
import type { ActionContext, CastRule, Failure } from '../context';
import { DOOR_OPEN_TICKS } from './doors';

/** bot.walkTo's default tolerance, in tiles (Chebyshev, the game's metric). */
export const WALK_TOLERANCE = 3;

/** The most ticks one walk takes, whatever its route; a step's ticks left may cap it lower (WalkOptions). */
export const WALK_MAX_TICKS = 200;

/**
 * Ticks a walk leaves its step by default: enough to act on the result (a log, a count) and return. A
 * `reserveTicks` passed in its place must count the send that follows the walk, one tick, as well as
 * the waits after it.
 */
export const WALK_RESERVE_TICKS = 3;

/** A walk's ticks on top of its route's: one door taking both open attempts and the walk beside it. */
export const WALK_BASE_TICKS = 2 * DOOR_OPEN_TICKS + 20;

/** Ticks per tile of route: walking pace (1 tile a tick) with as much again for slack. */
export const WALK_TICKS_PER_TILE = 2;

export type WalkResult =
    | { ok: true; message: string }
    | (Failure<
          | 'bad-coordinates'
          | 'no-player'
          | 'no-path'
          | 'no-blade'
          | 'no-connector'
          | 'climb-failed'
          | 'cross-failed'
          | 'dead-end'
          | 'stuck'
          | 'gave-up'
          | 'no-progress'
          | 'timeout'
          | 'no-time'
      > & {
          /** A `timeout` of a walk across planes that was still on its way (see timedOutAdvancing). */
          advancing?: boolean;
      });

/** Matches the `no-path` message of a walk refused by `WalkOptions.maxRouteTiles`. */
export const ROUTE_TOO_LONG = /tiles, over the \d+ allowed$/;

export interface WalkOptions {
    /**
     * The destination's level. Default: the bot's own level when the run's first walk to the tile starts, kept for its
     * later walks there until one arrives (walk.ts `settledLevel`); level 0 when the destination is on the other side
     * of the surface/underground divide (z >= 6400), or when the bot starts on an upper floor with no way to the tile
     * there and the ground has one. A tile that exists on both floors needs the level said. A destination on another
     * plane than the bot is reached by staircase or ladder (lib/connectors.ts).
     */
    level?: number;
    /** The most ticks the walk may take; default WALK_MAX_TICKS. */
    maxTicks?: number;
    /**
     * Ticks the step still needs once the walk is over (the op and waits that follow it, and the one
     * tick of its send); default WALK_RESERVE_TICKS. The walk takes at most the step's ticks left (ActionContext.stepTicksLeft) less
     * these, so the step finishes inside its tick budget instead of the engine ending the run `stuck`.
     */
    reserveTicks?: number;
    /**
     * Requirement tokens the caller has checked the account meets that its state does not show: a quest done
     * (`quest:runemysteries`), the wizard it came into the essence mine by (`other:came from aubury`). A move that
     * asks one is planned only with it (lib/account.ts).
     */
    met?: Iterable<string>;
    /**
     * Refuse (`no-path`, message matching `ROUTE_TOO_LONG`) a walk whose first direct route on the plane is longer than
     * this many tiles, before taking a step: for a short hop toward a spot that is near as the crow flies but far round
     * (across a pond, past a cliff). A walk planned through graph hops (connectors) is not limited. Default: no limit.
     */
    maxRouteTiles?: number;
    /**
     * Ends the walk `ok` as soon as the state passes, wherever the bot then stands: asked before each route,
     * after each door opened and each leg. For a walk whose goal is not a tile (actions/approach.ts).
     */
    done?: (s: BotWorldState) => boolean;
    /** The walk starts where a move of its way has just put the bot, whose script may still hold it (`Walk.landing`). */
    landed?: boolean;
    /**
     * Whether the walk may cast a spellbook teleport (actions/teleport.ts TELEPORTS) when it is at least
     * SPELL_MIN_SAVING_TICKS shorter than the way without: the runes held (or a worn staff) and the Magic level
     * decide, and it spends the runes (law runes above all, which a plan may carry for something else, such as a
     * teleport out of a quest area). Default false: opt in with `true` for a cast the plan counts on, which keeps no runes
     * back for later legs, or with the runes a cast must leave in the pack. A route's `spells` (lib/route.ts RouteDef) lets every walk cast besides, whatever this says.
     */
    spells?: CastRule;
}

/**
 * A walk that ended `timeout` nearer its destination than it started (`before` and `after` are the
 * distances): it ran out of ticks still closing in, and walking again carries on, so a caller counting
 * failed walks does not count it. A walk across planes (to a staircase, then a floor above) cannot be
 * judged by distance, so it says itself (`advancing`).
 */
export const timedOutAdvancing = (r: WalkResult, before: number, after: number): boolean =>
    !r.ok && r.reason === 'timeout' && (after < before || r.advancing === true);

/**
 * The tick budget of a walk whose first route is `tiles` long (a partial one to the destination),
 * capped at `maxTicks`.
 */
export const walkBudgetTicks = (tiles: number, maxTicks = WALK_MAX_TICKS): number =>
    Math.min(maxTicks, WALK_BASE_TICKS + WALK_TICKS_PER_TILE * tiles);

/**
 * The ticks a walk may take: `opts.maxTicks` (default WALK_MAX_TICKS) and the step's ticks left less the
 * ticks it still needs after the walk. `noTime` is the `no-time` result when none is left (nothing to send).
 */
export function walkBudget(
    ctx: ActionContext,
    opts: WalkOptions,
    what: string,
): { maxTicks: number; reserve: number; noTime?: WalkResult } {
    const left = ctx.stepTicksLeft();
    const reserve = opts.reserveTicks ?? WALK_RESERVE_TICKS;
    const maxTicks = Math.min(opts.maxTicks ?? WALK_MAX_TICKS, left === undefined ? Infinity : left - reserve);
    if (maxTicks > 0) return { maxTicks, reserve };
    const noTime: WalkResult = {
        ok: false,
        reason: 'no-time',
        message: `No time to walk to ${what}: the step has ${left} ticks left and needs ${reserve} after the walk`,
    };
    return { maxTicks, reserve, noTime };
}

/**
 * A failed leg of a walk across planes, as that walk's failure. A `timeout` (or a `no-time`, the budget
 * spent) of a walk that `progressed` is an advancing `timeout`: walking again carries on. Without progress
 * the leg's own result stands, so a caller's failure count bounds a walk that goes nowhere.
 */
export function failedLeg(r: Extract<WalkResult, { ok: false }>, progressed: boolean, prefix = ''): WalkResult {
    const message = prefix + r.message;
    if (progressed && (r.reason === 'timeout' || r.reason === 'no-time'))
        return { ok: false, reason: 'timeout', advancing: true, message };
    return { ...r, message };
}
