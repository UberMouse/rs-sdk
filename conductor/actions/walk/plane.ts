// The walk on one plane: walkOnPlane, its routes (route, npcTiles, routeTiles) and legs (walkLeg), its budget (walkBudget, walkBudgetTicks), and the WalkResult and WalkOptions types with their tick constants.
import type { BotWorldState } from '../../../sdk/types';
import { log, type Op } from '../../core/op';
import { barredDoors } from '../../lib/barred-doors';
import { chebyshev, UNDERGROUND_Z } from '../../lib/connectors';
import { npcBlocksPlayers } from '../../lib/packs';
import { isInWilderness, squareReachesWilderness, wildernessBorder } from '../../lib/wilderness';
import type { ActionContext, CastRule, Failure } from '../context';
import { canPayToll, TOLL_GATE_LOCS, TOLL_LEVEL } from '../toll';
import { collisionPaths, type DoorInfo, type PathResult, type Waypoint } from '../paths';
import {
    awaitLeg,
    backTo,
    DOOR_OPEN_TICKS,
    DOOR_REACH,
    doorKey,
    knownLocked,
    mayReturn,
    openDoorBy,
    outOfTime,
    pause,
    type Point,
    posOf,
    retryRemembered,
    sendWalk,
    tileKey,
    tryOpenDoor,
    type Walk,
    seenOpen,
} from './doors';

/** bot.walkTo's default tolerance, in tiles (Chebyshev, the game's metric). */
export const WALK_TOLERANCE = 3;

/** Route queries before the walk gives up (upstream MAX_ITERATIONS). */
const MAX_ROUTES = 50;

/** How close an intermediate waypoint must be passed. */
const WAYPOINT_PASS = 2;
/** The longest leg `legEnd` makes, in route tiles, and how much longer than its straight line. */
const LONG_LEG_TILES = 36;
const LONG_LEG_WIND = 1.4;
/** A leg is not run past a waypoint this near an NPC the route goes round. */
const BLOCKER_TILES = 2;
/** Within this many tiles of the Wilderness a leg keeps to the route's own turns: how far a leg's path can bulge. */
const WILDERNESS_MARGIN = 18;
/** How far ahead of a state that trails a running bot may be: one and two ticks' run. */
const AHEAD_TILES = [2, 4] as const;
/** Waypoints in a row the bot does not move toward before it tries a door and re-routes. */
const STUCK_WAYPOINTS = 3;
/** Routes in a row that bring the bot no closer before it tries a door, then gives up. */
const POOR_PROGRESS_LIMIT = 3;

/**
 * The last click of this process's walks near the Wilderness, by player: a walk started while the bot is still on the
 * way to one (the one before it returned within its tolerance, timed out or was cut off) checks its own first click
 * from there too. Kept for LAST_CLICK_TICKS, the longest leg at walking pace.
 */
const lastClicks = new Map<string, { tile: Point; tick: number }>();
const LAST_CLICK_TICKS = 40;

/** Forgets every player's last click (for tests: the memory is the process's). */
export function forgetClicks(): void {
    lastClicks.clear();
}

/** The click the player of `s` may still be walking to. */
function stillHeading(s: BotWorldState): Point | undefined {
    const c = lastClicks.get(s.player?.name ?? '');
    if (!c || c.tick > s.tick || s.tick - c.tick > LAST_CLICK_TICKS) return undefined;
    return chebyshev(posOf(s.player!), c.tile) > 0 ? c.tile : undefined;
}

/**
 * A leg that stopped short having moved less than this (straight line) is stuck: under one running
 * tick's distance, so something blocked the bot rather than the leg running out of ticks mid-stride.
 */
const STUCK_MOVE_TILES = 2;
/**
 * The client routes inside its 104x104 scene, and a destination beyond the scene is clamped to its edge tile,
 * often water or rock, where the route fails and the bot stays put (a 37-tile diagonal west of Brimhaven did).
 * A waypoint inside the scene is one send; one outside it is walked as hops that end inside it. Every new send
 * of a moving bot costs a tick standing (measured, conductor4w9), so a hop goes as far as the scene allows.
 */
const SCENE_TILES = 104;
/** Tiles kept between a hop and the scene's edge. */
const SCENE_MARGIN = 4;
/**
 * The longest hop where the state carries no scene position, and the shortest hop otherwise. The scene is
 * rebuilt when the bot comes within 16 tiles of an edge, so a target this near is always inside it.
 */
export const HOP_TILES = 14;
/** How close an interim point of a long leg must be passed before the next is sent. */
const INTERIM_PASS = 3;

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

/** A route's last waypoint; undefined for a failed or empty route. */
const lastWaypoint = (p: PathResult) => (p.success ? p.waypoints.at(-1) : undefined);
/** A tile's own offset and its four cardinal neighbours'. */
const NEIGHBOURS: readonly (readonly [number, number])[] = [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
];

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
 * Walks to within `tolerance` tiles of (x, z) on the bot's level, along routes from the pathfinder, one
 * waypoint at a time, opening the doors and gates on the way. A route that stops short is walked once
 * (doors open and the map loads along it); stopping at the same tile again is `dead-end`. `stuck` is
 * no closer after three routes and no door to open; `no-path` is no route at all; `gave-up` is 50 routes
 * without arriving; `timeout` is the tick budget spent (walkBudgetTicks, capped to the step's ticks left
 * less `reserveTicks`), wherever the bot then stands; `no-time` is a step with no ticks left to walk in,
 * nothing sent. A walk to a destination outside the Wilderness (surface or Edgeville dungeon) that starts outside
 * it keeps out of it: where the shortest route crosses it the way round is walked (roundWilderness), and with no way
 * round the walk is `no-path`. Near the edge each click is checked against the client's own way to it (safeClick).
 */
export function* walkOnPlane(
    ctx: ActionContext,
    x: number,
    z: number,
    tolerance = WALK_TOLERANCE,
    opts: WalkOptions = {},
): Op<WalkResult> {
    if (!Number.isFinite(x) || !Number.isFinite(z))
        return {
            ok: false,
            reason: 'bad-coordinates',
            message: `walkTo requires numeric coordinates - got (${x}, ${z}). Nearby entities (players included) expose them as .x/.z; your own position is state.player.worldX/.worldZ`,
        };
    const start = ctx.state();
    if (!start.player) return { ok: false, reason: 'no-player', message: 'No player state' };
    const target = { x, z };
    let pos = posOf(start.player);
    const done = () => opts.done?.(ctx.state()) === true;
    if (chebyshev(pos, target) <= tolerance || done()) return { ok: true, message: 'Already at destination' };

    // The step's budget caps the walk's, keeping back what the step does after it.
    const { maxTicks, noTime } = walkBudget(ctx, opts, `(${x}, ${z})`);
    if (noTime) return noTime;
    const avoided = knownLocked(start);
    const remembered = new Set(avoided.keys());
    // Doors whose script turns this account away, by tile: never opened, and walled once a route runs through one.
    const barred = new Map(
        barredDoors(start, opts.met)
            .filter(d => d.level === start.player!.level)
            .map(d => [tileKey(d), d]),
    );
    const w: Walk = {
        ctx,
        paths: ctx.pathfinder ?? collisionPaths,
        target,
        startTick: start.tick,
        deadline: start.tick + maxTicks,
        avoided,
        remembered,
        barred,
        doorFails: new Map(),
        doorRetries: 0,
        returns: new Map(),
        ...(opts.done && { done: opts.done }),
        ...(opts.landed && { landing: { at: pos, refused: false, repeats: 0 } }),
    };
    const timedOut = (): WalkResult => {
        const p = ctx.state().player;
        const at = p ? `(${p.worldX}, ${p.worldZ})` : 'an unknown tile';
        return {
            ok: false,
            reason: 'timeout',
            message: `Walk to (${x}, ${z}) ran out of its ${w.deadline - w.startTick} ticks at ${at}`,
        };
    };

    let budgeted = false;
    let poorProgress = 0;
    // Where the last partial route stopped: walking the same dead end twice cannot succeed.
    let lastPartialEnd: Point | null = null;
    // Progress is closing on the destination, not distance walked: an oscillating route moves every
    // time without getting closer.
    let bestRemaining = chebyshev(pos, target);
    // A walk to a destination outside the Wilderness never takes a route through it (PvP, items lost on death),
    // unless it starts inside: its first waypoints are then in the Wilderness too, and refusing them would
    // keep a bot there from ever walking out (the critical Wilderness guard ends task runs; this is for
    // manual and recovery use).
    const destinationTame =
        !isInWilderness(start.player.level, x, z) && !isInWilderness(start.player.level, pos.x, pos.z);
    w.tame = destinationTame;
    const floor = start.player.level;
    /** Close enough to the Wilderness that the client's own path to a click could stray into it. */
    const nearEdge = (p: Point) =>
        destinationTame && floor === 0 && squareReachesWilderness(p.x, p.z, WILDERNESS_MARGIN);
    /** The click the bot may still be walking to: a leg is passed short of it. */
    let heading = stillHeading(start);

    routes: for (let i = 0; i < MAX_ROUTES; i++) {
        if (outOfTime(w)) return timedOut();
        if (done()) return { ok: true, message: 'Arrived' };
        let path = route(w, destinationTame, tolerance);
        let end = lastWaypoint(path);
        if (!end) {
            yield* pause(w, 1);
            path = route(w, destinationTame, tolerance);
            end = lastWaypoint(path);
            if (!end) {
                // The usual cause is a destination that is itself blocked (a wall, a loc's tile), not
                // broken collision data: say which.
                if (retryRemembered(w)) continue;
                const level = ctx.state().player?.level ?? 0;
                const why =
                    path.error ?? (w.paths.walkable(level, x, z) ? 'no waypoints' : 'destination tile is blocked');
                return {
                    ok: false,
                    reason: 'no-path',
                    message: `No path to (${x}, ${z}) from (${pos.x}, ${pos.z}): ${why}`,
                };
            }
        }
        const { waypoints } = path;
        // Doors the route crosses, opened as the bot comes within reach of them.
        const doors = w.paths.doorsAlong(waypoints);
        let walled = false;
        for (const d of doors) {
            const key = doorKey(d);
            if (!barred.has(tileKey(d)) || w.avoided.has(key)) continue;
            w.avoided.set(key, d);
            walled = true;
            yield* log(`walk: the account may not pass the door at (${d.x}, ${d.z}); routing around it`);
        }
        if (walled) continue;
        const routeStart = pos;
        const wild = destinationTame ? waypoints.find(wp => isInWilderness(wp.level, wp.x, wp.z)) : undefined;
        if (wild)
            return {
                ok: false,
                reason: 'no-path',
                message: `Route to (${x}, ${z}) crosses the Wilderness at (${wild.x}, ${wild.z}) and there is no way round it; not walking it`,
            };
        if (!budgeted && opts.maxRouteTiles !== undefined) {
            const tiles = routeTiles(pos, waypoints, target);
            if (tiles > opts.maxRouteTiles)
                return {
                    ok: false,
                    reason: 'no-path',
                    message: `Route to (${x}, ${z}) from (${pos.x}, ${pos.z}) is ${tiles} tiles, over the ${opts.maxRouteTiles} allowed`,
                };
        }
        if (!budgeted) {
            w.deadline = w.startTick + walkBudgetTicks(routeTiles(pos, waypoints, target), maxTicks);
            budgeted = true;
        }

        // A partial route is worth walking once; a re-query from its end that ends there again loops.
        const partial = path.reachedDestination === false && chebyshev(end, target) > tolerance;
        if (partial && lastPartialEnd && end.x === lastPartialEnd.x && end.z === lastPartialEnd.z) {
            if (!(yield* tryOpenDoor(w))) {
                if (w.noBlade) return noBladeFailure(w.noBlade, x, z);
                if (retryRemembered(w)) {
                    lastPartialEnd = null;
                    continue;
                }
                const short = Math.round(chebyshev(end, target));
                return {
                    ok: false,
                    reason: 'dead-end',
                    message: `Path to (${x}, ${z}) stops ${short} tiles short at (${end.x}, ${end.z}) - the rest is unroutable from here (locked door or separate room?)`,
                };
            }
            lastPartialEnd = null;
            continue;
        }
        lastPartialEnd = partial ? { x: end.x, z: end.z } : null;

        const shut = new Set(doors.map(tileKey));
        let stuckInARow = 0;
        const blockers = npcTiles(ctx.state());
        // The client's own path knows no NPC in the way and no border to keep to: there the route's own turns are clicked.
        const stop = (wp: Point) =>
            nearDoor(new Set(doors.filter(d => !seenOpen(ctx.state(), d)).map(tileKey)), wp) ||
            blockers.some(b => chebyshev(b, wp) <= BLOCKER_TILES) ||
            nearEdge(wp);
        const inScene = (wp: Point) => sceneReach(w, pos, wp).inside;
        /** The first waypoint the bot has not passed. */
        let at = 0;
        while (at < waypoints.length) {
            if (outOfTime(w)) return timedOut();
            let first = at;
            at = legEnd(pos, waypoints, at, stop, inScene);
            let wp = waypoints[at]!;
            if (shut.size > 0 && nearDoor(shut, wp) && chebyshev(pos, wp) <= DOOR_REACH) {
                const from = posOf(w.ctx.state().player ?? { worldX: pos.x, worldZ: pos.z });
                const opened = yield* openDoorBy(w, doors, shut, wp);
                if (w.noBlade) return noBladeFailure(w.noBlade, x, z);
                if (done()) return { ok: true, message: 'Arrived' };
                const door = opened === 'already-open' ? undefined : opened;
                if (door) {
                    // A click beyond the door goes out at once. One on this side waits to see whether the door walks the
                    // bot through (walkedThrough), as it would walk it back.
                    const p = posOf(ctx.state().player ?? { worldX: pos.x, worldZ: pos.z });
                    const next = waypoints[legEnd(p, waypoints, at, stop, inScene)]!;
                    if (doorSide(door, next) === doorSide(door, from)) yield* pause(w, 1);
                }
                const here = w.ctx.state().player;
                if (door && here && walkedThrough(door, from, posOf(here), [routeStart, ...waypoints])) {
                    pos = posOf(here);
                    const ahead = pastDoor(waypoints, at, door, pos);
                    if (at < ahead) {
                        at = ahead;
                        continue;
                    }
                }
                // With the door open the leg may go on through it, and a click on the tile the bot stands on costs a tick.
                if (opened && here) {
                    pos = posOf(here);
                    at = legEnd(pos, waypoints, at, stop, inScene);
                    wp = waypoints[at]!;
                }
            }

            // Near the Wilderness the click is checked against the client's own way to it, which may not be the route's.
            let click: Point = wp;
            /** The waypoint the leg leaves the bot heading for when it clicks short of `wp`. */
            let short: number | undefined;
            if (chebyshev(pos, wp) > 0 && [pos, wp, heading ?? pos].some(nearEdge)) {
                // A bot stopped on its last click is where it shows. A moving one is ahead of or behind it.
                const origins = heading ? [pos, w.before ?? pos, heading, ...aheadOf(w, pos, heading)] : [pos];
                const safe = safeClick(w, [pos, ...waypoints.slice(first, at + 1)], origins, inScene);
                if (!safe) {
                    yield* log(`walk: no click from (${pos.x}, ${pos.z}) keeps out of the Wilderness; routing again`);
                    // A tick for a moving bot to get where it was going.
                    yield* pause(w, 1);
                    heading = undefined;
                    break;
                }
                if (chebyshev(safe.tile, wp) > 0) {
                    click = safe.tile;
                    short = first + safe.passed;
                }
            }

            // Intermediate waypoints only need passing near; the last must honour the caller's
            // tolerance, or a tolerance under 2 could never be met. Near the Wilderness too: safeClick checks the next
            // click from short of a turn, and a leg made to stand on one reads a state that trails as stuck.
            const last = click === end;
            if (destinationTame) lastClicks.set(start.player.name, { tile: click, tick: ctx.state().tick });
            // The door this leg goes through: it looked open, or the leg would end before it. One out of the client's
            // scene is not what stops a click.
            const line = [waypoints[first - 1] ?? routeStart, ...waypoints.slice(first, at + 1)];
            const ahead = doors.find(
                d => mayReturn(w, d) && d.shape === 0 && inScene(d) && crossesDoorway(d, line, pos, wp),
            );
            const pass = last ? Math.min(WAYPOINT_PASS, tolerance) : WAYPOINT_PASS;
            const leg = yield* walkLeg(w, click, pass, pos, !!ahead);
            // Stuck legs move the bot too: the next leg and the route's progress are judged from here.
            pos = leg.pos;
            // Also after a leg that read as stuck: a state that trails may not show the bot moving yet.
            heading = chebyshev(pos, click) > 0 ? click : undefined;
            if (chebyshev(pos, target) <= tolerance || done()) return { ok: true, message: 'Arrived' };
            if (leg.status === 'replan') {
                // The route was not walked to its end.
                lastPartialEnd = null;
                continue routes;
            }
            // Stopped before a door it took for open: that was somebody else's passage.
            const shutAgain = ahead && (w.refused || !seenOpen(ctx.state(), ahead));
            if (leg.status === 'stuck' && shutAgain && doorSide(ahead, pos) !== doorSide(ahead, wp)) {
                const back = yield* backTo(w, ahead);
                pos = posOf(w.ctx.state().player ?? { worldX: pos.x, worldZ: pos.z });
                heading = undefined;
                if (back) {
                    yield* log(
                        `walk: the door at (${ahead.x}, ${ahead.z}) was open for somebody else; opening it again`,
                    );
                    shut.add(tileKey(ahead));
                    at = first;
                    stuckInARow = 0;
                    continue;
                }
            }
            if (leg.status === 'stuck') {
                if (++stuckInARow >= STUCK_WAYPOINTS) {
                    const opened = yield* tryOpenDoor(w);
                    if (w.noBlade) return noBladeFailure(w.noBlade, x, z);
                    if (!opened) break;
                    // The way on is judged from where the open left the bot: a gate walks it through.
                    pos = posOf(w.ctx.state().player ?? { worldX: pos.x, worldZ: pos.z });
                    lastPartialEnd = null;
                    continue routes;
                }
            } else stuckInARow = 0;
            // A leg that ran out of ticks still moving (walking, not running) has not passed its waypoint: going on
            // past it would skip a turn a leg has to stop at. The last one is left for a new route.
            if (short !== undefined) at = short;
            else if (leg.status !== 'progress' || last) at++;
        }

        const remaining = chebyshev(pos, target);
        if (remaining < bestRemaining) {
            bestRemaining = remaining;
            poorProgress = 0;
        } else if (++poorProgress >= POOR_PROGRESS_LIMIT) {
            if (!(yield* tryOpenDoor(w))) {
                if (w.noBlade) return noBladeFailure(w.noBlade, x, z);
                return { ok: false, reason: 'stuck', message: `Stuck at (${pos.x}, ${pos.z})` };
            }
            pos = posOf(w.ctx.state().player ?? { worldX: pos.x, worldZ: pos.z });
            poorProgress = 0;
        }
    }
    if (outOfTime(w)) return timedOut();
    return { ok: false, reason: 'gave-up', message: `Could not reach (${x}, ${z}) - stopped at (${pos.x}, ${pos.z})` };
}

/** The walk's end when a web needs a slash weapon the bot does not wield. */
function noBladeFailure(web: Point, x: number, z: number): WalkResult {
    return {
        ok: false,
        reason: 'no-blade',
        message: `No slash weapon: the web at (${web.x}, ${web.z}) on the way to (${x}, ${z}) needs a sword, scimitar, axe or other slashing weapon wielded`,
    };
}

/**
 * A route from where the bot stands now, around the doors this walk gave up on. With `tame` (the walk may not enter
 * the Wilderness) a route that crosses it gives way to the one round it, where there is one.
 */
function route(w: Walk, tame: boolean, tolerance: number): PathResult {
    const p = w.ctx.state().player;
    if (!p) return { success: false, waypoints: [], error: 'No player state available' };
    // Without the toll the Al Kharid gate is a wall: the route goes round it.
    const avoid = [...w.avoided.values()];
    if (p.level === TOLL_LEVEL && !canPayToll(w.ctx.state()))
        for (const g of TOLL_GATE_LOCS) {
            const door = w.paths.doorAt(TOLL_LEVEL, g.x, g.z);
            if (door && !avoid.includes(door)) avoid.push(door);
        }
    const from = { x: p.worldX, z: p.worldZ, level: p.level };
    const path = routeFrom(w, from, avoid, []);
    if (!tame || !path.waypoints.some(wp => isInWilderness(wp.level, wp.x, wp.z))) return path;
    return roundWilderness(w, from, avoid, path, tolerance) ?? path;
}

/**
 * The shortest route that keeps out of the Wilderness, for a walk whose shortest (`crossing`) goes through it, or
 * undefined when none ends as near the destination. It is walled off WILDERNESS_MARGIN tiles out, as far as a leg's
 * own path can stray from its route; where that leaves no way (the walk's start or destination is within the margin,
 * or the only way round runs inside it) at the edge itself, and the legs there stop at each turn (`stop`).
 */
function roundWilderness(
    w: Walk,
    from: Waypoint,
    avoid: DoorInfo[],
    crossing: PathResult,
    tolerance: number,
): PathResult | undefined {
    const gap = (r: PathResult) => {
        const end = lastWaypoint(r);
        return end ? chebyshev(end, w.target) : Infinity;
    };
    const near = Math.max(tolerance, gap(crossing));
    for (const margin of [WILDERNESS_MARGIN, 0]) {
        // A wall between the bot and its destination would only shut it in or out.
        if (margin && [from, w.target].some(t => squareReachesWilderness(t.x, t.z, margin))) continue;
        const round = routeFrom(w, from, avoid, wildernessBorder(from.z >= UNDERGROUND_Z, margin));
        if (gap(round) <= near && !round.waypoints.some(wp => isInWilderness(wp.level, wp.x, wp.z))) return round;
    }
    return undefined;
}

/** The tiles stepped on from `a` (excluded) to `b`, diagonally first and then straight. */
function tilesTo(a: Point, b: Point): Point[] {
    const out: Point[] = [];
    for (let t = a; t.x !== b.x || t.z !== b.z;) {
        t = { x: t.x + Math.sign(b.x - t.x), z: t.z + Math.sign(b.z - t.z) };
        out.push(t);
    }
    return out;
}

/** Where a bot shown at `from` and walking to `to` may already be: the tiles 2 and 4 steps along the client's way. */
function aheadOf(w: Walk, from: Point, to: Point): Point[] {
    const level = w.ctx.state().player?.level ?? 0;
    const way: Point[] = [];
    let at = from;
    for (const wp of w.paths.findPath({ ...from, level }, to, []).waypoints) {
        way.push(...tilesTo(at, wp));
        at = wp;
    }
    return AHEAD_TILES.flatMap(n => way[n - 1] ?? []);
}

/** Whether the way the client would take by itself from `from` to a click on `to` enters the Wilderness. */
function strays(w: Walk, from: Point, to: Point): boolean {
    if (chebyshev(from, to) === 0) return false;
    const level = w.ctx.state().player?.level ?? 0;
    let at = from;
    for (const wp of w.paths.findPath({ ...from, level }, to, []).waypoints) {
        if (tilesTo(at, wp).some(t => isInWilderness(level, t.x, t.z))) return true;
        at = wp;
    }
    return false;
}

/**
 * The tile to click for a leg along `line` (the bot's tile, then the route's waypoints up to the one the leg is for):
 * the farthest tile of it that the client's way reaches from every one of `origins` (where the bot may be when the
 * click lands) without entering the Wilderness, with `passed` the waypoints of the line at or before it. Undefined
 * when there is none. The line cuts across what the route walks round, so a tile of it may be a loc's or a wall's:
 * those are left out, as the client would walk to beside them by a way not checked here.
 */
function safeClick(
    w: Walk,
    line: readonly Point[],
    origins: readonly Point[],
    inScene: (p: Point) => boolean,
): { tile: Point; passed: number } | undefined {
    const tiles = line.slice(1).flatMap((to, i) => {
        const steps = tilesTo(line[i]!, to);
        return steps.map((tile, k) => ({ tile, passed: k === steps.length - 1 ? i + 1 : i }));
    });
    const from = [...new Map(origins.map(o => [tileKey(o), o])).values()];
    const level = w.ctx.state().player?.level ?? 0;
    return tiles.findLast(
        ({ tile }) => inScene(tile) && w.paths.walkable(level, tile.x, tile.z) && from.every(o => !strays(w, o, tile)),
    );
}

/** The pathfinder's route from `from` with the `walled` tiles shut, and round the NPCs standing now. */
function routeFrom(
    w: Walk,
    from: Waypoint,
    avoid: DoorInfo[],
    walled: readonly { x: number; z: number }[],
): PathResult {
    // Round the NPCs standing now: the server's walk does not pass through them, so a route through one
    // leaves the bot where it stands. When they leave no route to where the open ground does reach (a doorway
    // one of them fills), the plain route is walked: it moves when they do.
    const occupied = npcTiles(w.ctx.state());
    if (occupied.length === 0) return w.paths.findPath(from, w.target, avoid, walled);
    const round = w.paths.findPath(from, w.target, avoid, [...walled, ...occupied]);
    if (round.success && round.reachedDestination !== false) return round;
    const plain = w.paths.findPath(from, w.target, avoid, walled);
    return plain.success && plain.reachedDestination !== false ? plain : round.success ? round : plain;
}

/**
 * The tiles the NPCs near the bot that block players (`blockwalk=all`; a cow or a guard is walked through) stand on (a larger NPC's whole footprint from its south-west tile). `x`/`z` are
 * the render position, which trails a moving NPC and is offset for a larger one: the route tile is `tileX`/`tileZ`.
 */
export function npcTiles(state: BotWorldState): Point[] {
    const out: Point[] = [];
    for (const n of state.nearbyNpcs ?? []) {
        if (!npcBlocksPlayers(n.id)) continue;
        const size = Math.max(1, n.size ?? 1);
        const sw = { x: n.tileX ?? n.x, z: n.tileZ ?? n.z };
        for (let dx = 0; dx < size; dx++) for (let dz = 0; dz < size; dz++) out.push({ x: sw.x + dx, z: sw.z + dz });
    }
    return out;
}

/** Tiles from `from` along `waypoints`, and on to `target` in a line where a partial route stops short. */
function routeTiles(from: Point, waypoints: readonly Waypoint[], target: Point): number {
    let tiles = 0;
    let at = from;
    for (const wp of waypoints) {
        tiles += chebyshev(at, wp);
        at = wp;
    }
    return tiles + chebyshev(at, target);
}

/**
 * The waypoint of `path` to click from `from`, at `first` or later: the farthest one, as the client's own path takes the
 * turns between. A click costs a tick when it lands on an odd tile or late, and cancels a make or is lost in a cast's
 * delay. The leg stays within LONG_LEG_TILES of route and `inScene` (a click outside the client's scene stops at its
 * edge), is not so winding that running the straight line's ticks (awaitLeg's limit) would not cover it, and stops at
 * a `stop` waypoint and at the one before it. A waypoint the bot stands on is passed, unless it is the last.
 */
export function legEnd(
    from: Point,
    path: readonly Point[],
    first: number,
    stop: (wp: Point) => boolean,
    inScene: (wp: Point) => boolean,
): number {
    let i = first;
    while (i < path.length - 1 && chebyshev(from, path[i]!) === 0) i++;
    let tiles = chebyshev(from, path[i]!);
    for (; i < path.length - 1; i++) {
        const next = path[i + 1]!;
        tiles += chebyshev(path[i]!, next);
        if (stop(path[i]!) || stop(next) || !inScene(next)) break;
        if (tiles > LONG_LEG_TILES || tiles > chebyshev(from, next) * LONG_LEG_WIND + WAYPOINT_PASS) break;
    }
    return i;
}

/** Which side of the door's wall `p` is on (angle: 0 west edge of its tile, 1 north, 2 east, 3 south). */
const doorSide = (d: DoorInfo, p: Point) =>
    d.angle === 0 ? p.x >= d.x : d.angle === 1 ? p.z > d.z : d.angle === 2 ? p.x > d.x : p.z >= d.z;

/** Whether `path` goes through the doorway (straight across the door's edge) from the side of `from` to that of `to`. */
const crossesDoorway = (d: DoorInfo, path: readonly Point[], from: Point, to: Point) =>
    path.some((b, i) => {
        const a = path[i - 1];
        const inLine = (p: Point) => (d.angle === 1 || d.angle === 3 ? p.x === d.x : p.z === d.z);
        return (
            !!a && inLine(a) && inLine(b) && doorSide(d, a) === doorSide(d, from) && doorSide(d, b) === doorSide(d, to)
        );
    });

/**
 * The open itself took the bot across the doorway (the Taverley cauldron doors walk it through and shut behind it):
 * it was on one side when Open was sent and stands next to the door on the other, the way the route crosses it. The
 * side alone is not enough: it is a whole half-plane, which a walk round a building leaves without using the door.
 */
const walkedThrough = (d: DoorInfo, from: Point, to: Point, path: readonly Point[]) =>
    d.shape === 0 &&
    doorSide(d, from) !== doorSide(d, to) &&
    chebyshev(to, d) <= 1 &&
    crossesDoorway(d, path, from, to);

/**
 * The first waypoint of `path` from `i` on that is neither behind a bot walked through `door` nor where it stands:
 * walking back to one on the side it came from crosses the door twice more. Never past the last.
 */
function pastDoor(path: readonly Point[], i: number, door: DoorInfo, at: Point): number {
    const behind = (p: Point) => chebyshev(p, door) <= 3 && doorSide(door, p) !== doorSide(door, at);
    let k = i;
    while (k < path.length - 1 && (behind(path[k]!) || chebyshev(path[k]!, at) === 0)) k++;
    return k;
}

/** A door on the route is on the waypoint's tile or a cardinal neighbour of it. */
const nearDoor = (shut: Set<string>, wp: Point) =>
    NEIGHBOURS.some(([dx, dz]) => shut.has(tileKey({ x: wp.x + dx, z: wp.z + dz })));

/** Whether `to` lies inside the client's scene, and the largest fraction of the line from -> to that stays inside it. */
function sceneReach(w: Walk, from: Point, to: Point): { inside: boolean; reach: number } {
    const p = w.ctx.state().player;
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) {
        const d = chebyshev(from, to);
        return { inside: d <= HOP_TILES, reach: HOP_TILES / d };
    }
    // player.x/z are scene coordinates in 1/128 tiles; the scene's corner is the world tile minus the scene tile.
    const baseX = p.worldX - (p.x >> 7);
    const baseZ = p.worldZ - (p.z >> 7);
    const lo = SCENE_MARGIN;
    const hi = SCENE_TILES - 1 - SCENE_MARGIN;
    const within = (x: number, z: number) => x - baseX >= lo && x - baseX <= hi && z - baseZ >= lo && z - baseZ <= hi;
    if (within(to.x, to.z)) return { inside: true, reach: 1 };
    let reach = 1;
    for (const [f, t, base] of [
        [from.x, to.x, baseX],
        [from.z, to.z, baseZ],
    ] as const) {
        const edge = t > f ? base + hi : base + lo;
        if (t !== f) reach = Math.min(reach, (edge - f) / (t - f));
    }
    return { inside: false, reach: Math.max(0, reach) };
}

/** The tile on the way from `from` to `to` that a hop ends at (at least HOP_TILES out, else as far as the scene reaches), or undefined where it is not walkable. */
function interimPoint(w: Walk, from: Point, to: Point, reach: number): Point | undefined {
    const d = chebyshev(from, to);
    const t = Math.min(1, Math.max(reach, Math.min(1, HOP_TILES / d)));
    const mid = { x: Math.round(from.x + (to.x - from.x) * t), z: Math.round(from.z + (to.z - from.z) * t) };
    const level = w.ctx.state().player?.level ?? 0;
    return w.paths.walkable(level, mid.x, mid.z) ? mid : undefined;
}

/** A leg that has stopped at `pos`: `arrived` within `tolerance` of `wp`, `stuck` if it moved under STUCK_MOVE_TILES from `base`, else `progress`. */
function legStatus(
    pos: Point,
    wp: Point,
    tolerance: number,
    base: Point,
): { status: 'arrived' | 'progress' | 'stuck'; pos: Point } {
    if (chebyshev(pos, wp) <= tolerance) return { status: 'arrived', pos };
    return { status: Math.hypot(pos.x - base.x, pos.z - base.z) < STUCK_MOVE_TILES ? 'stuck' : 'progress', pos };
}

/**
 * One leg toward a waypoint: `arrived` within `tolerance`, `stuck` (moved under STUCK_MOVE_TILES), `replan` (awaitLeg), else `progress`.
 * A waypoint beyond the client's scene is walked as a chain of hops inside it (see SCENE_TILES). With a door on the leg
 * (`doorAhead`) a click the client refuses is `stuck` at once: it finds no way through the door.
 */
function* walkLeg(
    w: Walk,
    wp: Point,
    tolerance: number,
    from: Point,
    doorAhead: boolean,
): Op<{ status: 'arrived' | 'progress' | 'stuck' | 'replan'; pos: Point }> {
    let start = from;
    let noHopTile = false;
    for (;;) {
        const scene = sceneReach(w, start, wp);
        if (scene.inside) break;
        const mid = interimPoint(w, start, wp, scene.reach);
        if (!mid) {
            noHopTile = true;
            break;
        }
        yield* sendWalk(w, mid, wp);
        if (w.refused && doorAhead) return { status: 'stuck', pos: start };
        const hop = yield* awaitLeg(w, mid, INTERIM_PASS, w.done);
        const q = hop.state.player;
        if (!q) return { status: 'stuck', pos: start };
        const at = posOf(q);
        if (hop.replan) return { status: 'replan', pos: at };
        // Closing on the waypoint is the progress; a hop that got nowhere is the leg stuck.
        // Stuck is measured from where the whole leg began (`from`): a hop that went nowhere ends it.
        if (w.done?.(hop.state) || chebyshev(at, wp) >= chebyshev(start, wp) - 1 || outOfTime(w, hop.state))
            return legStatus(at, wp, tolerance, from);
        start = at;
    }
    yield* sendWalk(w, wp, undefined, noHopTile);
    if (w.refused && doorAhead) return { status: 'stuck', pos: start };
    const moved = yield* awaitLeg(w, wp, tolerance, w.done);
    const p = moved.state.player;
    if (!p) return { status: 'stuck', pos: start };
    if (moved.replan) return { status: 'replan', pos: posOf(p) };
    // Every leg that did not arrive has stopped (or run out of ticks), so little movement is stuck.
    // Measured from `start`, the tail of the hops: the final send is judged on its own movement.
    return legStatus(posOf(p), wp, tolerance, start);
}
