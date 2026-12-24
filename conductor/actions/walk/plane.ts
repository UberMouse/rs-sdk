// The walk on one plane: a route at a time (route.ts), waypoint by waypoint (clicks.ts, legs.ts), through its doors
// (doors.ts).
import type { BotWorldState } from '../../../sdk/types';
import { log, type Op } from '../../core/op';
import { barredDoors } from '../../lib/barred-doors';
import { chebyshev } from '../../lib/connectors';
import { isInWilderness, squareReachesWilderness } from '../../lib/wilderness';
import type { ActionContext } from '../context';
import { collisionPaths, type DoorInfo, type PathResult, type Waypoint } from '../paths';
import { aheadOf, legEnd, noteClick, safeClick, stillHeading, WAYPOINT_PASS } from './clicks';
import { WALK_TOLERANCE, walkBudget, walkBudgetTicks, type WalkOptions, type WalkResult } from './contract';
import { backTo, DOOR_REACH, mayReturn, openDoorBy, seenOpen, standsOpen, tryOpenDoor } from './doors';
import { crossesDoorway, doorSide, nearDoor, pastDoor, walkedThrough } from './doorways';
import { isDone, outOfTime, pause, type Point, posOf, sceneReach, tileKey, type Walk, walkLeg } from './legs';
import { doorKey, knownLocked, retryRemembered } from './locked-doors';
import { lastWaypoint, npcTiles, route, routeTiles, throughShunned, WILDERNESS_MARGIN } from './route';

/** Route queries before the walk gives up (upstream MAX_ITERATIONS). */
const MAX_ROUTES = 50;

/** A leg is not run past a waypoint this near an NPC the route goes round. */
const BLOCKER_TILES = 2;

/** Waypoints in a row the bot does not move toward before it tries a door and re-routes. */
const STUCK_WAYPOINTS = 3;

/** Routes in a row that bring the bot no closer before it tries a door, then gives up. */
const POOR_PROGRESS_LIMIT = 3;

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
    if (chebyshev(posOf(start.player), target) <= tolerance || opts.done?.(ctx.state()) === true)
        return { ok: true, message: 'Already at destination' };

    // The step's budget caps the walk's, keeping back what the step does after it.
    const { maxTicks, noTime } = walkBudget(ctx, opts, `(${x}, ${z})`);
    if (noTime) return noTime;
    const w = newWalk(ctx, start, start.player, target, tolerance, maxTicks, opts);

    let budgeted = false;
    let poorProgress = 0;
    // Where the last partial route stopped: walking the same dead end twice cannot succeed.
    let lastPartialEnd: Point | null = null;
    // Progress is closing on the destination, not distance walked: an oscillating route moves every
    // time without getting closer.
    let bestRemaining = chebyshev(w.pos, target);

    for (let i = 0; i < MAX_ROUTES; i++) {
        if (outOfTime(w)) return timedOut(w);
        if (isDone(w)) return { ok: true, message: 'Arrived' };
        let path = route(w);
        if (!lastWaypoint(path)) {
            yield* pause(w, 1);
            path = route(w);
        }
        const end = lastWaypoint(path);
        if (!end) {
            if (retryRemembered(w)) continue;
            return noPath(w, path);
        }
        const { waypoints } = path;
        if (!w.saidThrough && throughShunned(w, path)) {
            w.saidThrough = true;
            yield* log(
                `walk: no way round shunned ground from (${w.pos.x}, ${w.pos.z}) to (${x}, ${z}); going through it`,
            );
        }
        const doors = w.paths.doorsAlong(waypoints);
        if (yield* wallBarred(w, doors)) continue;
        const refused = refusedRoute(w, waypoints, budgeted ? undefined : opts.maxRouteTiles);
        if (refused) return refused;
        if (!budgeted) {
            w.deadline = w.startTick + walkBudgetTicks(routeTiles(w.pos, waypoints, target), maxTicks);
            budgeted = true;
        }

        // A partial route is worth walking once; a re-query from its end that ends there again loops.
        const partial = path.reachedDestination === false && chebyshev(end, target) > tolerance;
        if (partial && lastPartialEnd && end.x === lastPartialEnd.x && end.z === lastPartialEnd.z) {
            lastPartialEnd = null;
            const opened = yield* tryOpenDoor(w);
            w.pos = standing(w);
            if (opened || isDone(w)) continue;
            if (w.noBlade) return noBladeFailure(w, w.noBlade);
            if (retryRemembered(w)) continue;
            const short = Math.round(chebyshev(end, target));
            return {
                ok: false,
                reason: 'dead-end',
                message: `Path to (${x}, ${z}) stops ${short} tiles short at (${end.x}, ${end.z}) - the rest is unroutable from here (locked door or separate room?)`,
            };
        }
        lastPartialEnd = partial ? { x: end.x, z: end.z } : null;

        const walked = yield* walkWaypoints(w, waypoints, doors);
        if (walked === 'replan') {
            // The route was not walked to its end.
            lastPartialEnd = null;
            continue;
        }
        if (walked !== 'walked') return walked;

        const remaining = chebyshev(w.pos, target);
        if (remaining < bestRemaining) {
            bestRemaining = remaining;
            poorProgress = 0;
        } else if (++poorProgress >= POOR_PROGRESS_LIMIT) {
            if (!(yield* tryOpenDoor(w)) && !isDone(w)) {
                if (w.noBlade) return noBladeFailure(w, w.noBlade);
                return { ok: false, reason: 'stuck', message: `Stuck at (${w.pos.x}, ${w.pos.z})` };
            }
            w.pos = standing(w);
            poorProgress = 0;
        }
    }
    if (outOfTime(w)) return timedOut(w);
    return {
        ok: false,
        reason: 'gave-up',
        message: `Could not reach (${x}, ${z}) - stopped at (${w.pos.x}, ${w.pos.z})`,
    };
}

/** The state a walk starts with. */
function newWalk(
    ctx: ActionContext,
    start: BotWorldState,
    player: NonNullable<BotWorldState['player']>,
    target: Point,
    tolerance: number,
    maxTicks: number,
    opts: WalkOptions,
): Walk {
    const { level } = player;
    const pos = posOf(player);
    const avoided = knownLocked(start);
    return {
        ctx,
        paths: ctx.pathfinder ?? collisionPaths,
        target,
        tolerance,
        player: player.name,
        level,
        pos,
        heading: stillHeading(start),
        startTick: start.tick,
        deadline: start.tick + maxTicks,
        avoided,
        remembered: new Set(avoided.keys()),
        // Doors whose script turns this account away, by tile: never opened, and walled once a route runs through one.
        barred: new Map(
            barredDoors(start, opts.met)
                .filter(d => d.level === level)
                .map(d => [tileKey(d), d]),
        ),
        doorFails: new Map(),
        doorRetries: 0,
        returns: new Map(),
        standOpen: new Set(),
        // A walk to a destination outside the Wilderness never takes a route through it (PvP, items lost on death),
        // unless it starts inside: its first waypoints are then in the Wilderness too, and refusing them would
        // keep a bot there from ever walking out (the critical Wilderness guard ends task runs; this is for
        // manual and recovery use).
        tame: !isInWilderness(level, target.x, target.z) && !isInWilderness(level, pos.x, pos.z),
        ...(opts.done && { done: opts.done }),
        ...(opts.landed && { landing: { at: pos, refused: false, repeats: 0 } }),
    };
}

/** Close enough to the Wilderness that the client's own path to a click could stray into it. */
const nearEdge = (w: Walk, p: Point) => w.tame && w.level === 0 && squareReachesWilderness(p.x, p.z, WILDERNESS_MARGIN);

function timedOut(w: Walk): WalkResult {
    const p = w.ctx.state().player;
    const at = p ? `(${p.worldX}, ${p.worldZ})` : 'an unknown tile';
    return {
        ok: false,
        reason: 'timeout',
        message: `Walk to (${w.target.x}, ${w.target.z}) ran out of its ${w.deadline - w.startTick} ticks at ${at}`,
    };
}

/** The walk's end with no route at all. */
function noPath(w: Walk, path: PathResult): WalkResult {
    const { x, z } = w.target;
    // The usual cause is a destination that is itself blocked (a wall, a loc's tile), not broken collision data: say
    // which.
    const level = w.ctx.state().player?.level ?? 0;
    const why = path.error ?? (w.paths.walkable(level, x, z) ? 'no waypoints' : 'destination tile is blocked');
    return {
        ok: false,
        reason: 'no-path',
        message: `No path to (${x}, ${z}) from (${w.pos.x}, ${w.pos.z}): ${why}`,
    };
}

/** The walk's end when a web needs a slash weapon the bot does not wield. */
function noBladeFailure({ target }: Walk, web: Point): WalkResult {
    return {
        ok: false,
        reason: 'no-blade',
        message: `No slash weapon: the web at (${web.x}, ${web.z}) on the way to (${target.x}, ${target.z}) needs a sword, scimitar, axe or other slashing weapon wielded`,
    };
}

/** Walls the doors of a route that the account may not pass; true when there was one, for a new route. */
function* wallBarred(w: Walk, doors: readonly DoorInfo[]): Op<boolean> {
    let walled = false;
    for (const d of doors) {
        const key = doorKey(d);
        if (!w.barred.has(tileKey(d)) || w.avoided.has(key)) continue;
        w.avoided.set(key, d);
        walled = true;
        yield* log(`walk: the account may not pass the door at (${d.x}, ${d.z}); routing around it`);
    }
    return walled;
}

/** Why a route is not walked: it crosses the Wilderness a tame walk keeps out of, or is longer than `maxTiles`. */
function refusedRoute(w: Walk, waypoints: readonly Waypoint[], maxTiles: number | undefined): WalkResult | undefined {
    const { x, z } = w.target;
    const wild = w.tame ? waypoints.find(wp => isInWilderness(wp.level, wp.x, wp.z)) : undefined;
    if (wild)
        return {
            ok: false,
            reason: 'no-path',
            message: `Route to (${x}, ${z}) crosses the Wilderness at (${wild.x}, ${wild.z}) and there is no way round it; not walking it`,
        };
    const tiles = maxTiles === undefined ? 0 : routeTiles(w.pos, waypoints, w.target);
    if (maxTiles === undefined || tiles <= maxTiles) return undefined;
    return {
        ok: false,
        reason: 'no-path',
        message: `Route to (${x}, ${z}) from (${w.pos.x}, ${w.pos.z}) is ${tiles} tiles, over the ${maxTiles} allowed`,
    };
}

/** A route being walked. */
interface RouteWalk {
    /** Where the bot stood when it was planned. */
    start: Point;
    waypoints: readonly Waypoint[];
    doors: readonly DoorInfo[];
    /** The tiles of its doors not known open yet. */
    shut: Set<string>;
    /** A waypoint a leg does not run past (legEnd). */
    stop: (wp: Point) => boolean;
    inScene: (wp: Point) => boolean;
}

/**
 * Walks a route's waypoints, opening its doors as the bot comes within reach of them. `walked` is the route's end, or the
 * point it got stuck at; `replan` a leg that ended for a new plan (awaitLeg); a result ends the walk.
 */
function* walkWaypoints(
    w: Walk,
    waypoints: readonly Waypoint[],
    doors: readonly DoorInfo[],
): Op<WalkResult | 'replan' | 'walked'> {
    const { ctx, target, tolerance } = w;
    const blockers = npcTiles(ctx.state());
    const r: RouteWalk = {
        start: w.pos,
        waypoints,
        doors,
        shut: new Set(doors.map(tileKey)),
        // The client's own path knows no NPC in the way and no border to keep to: there the route's own turns are clicked.
        stop: wp =>
            nearDoor(new Set(doors.filter(d => !seenOpen(ctx.state(), d)).map(tileKey)), wp) ||
            blockers.some(b => chebyshev(b, wp) <= BLOCKER_TILES) ||
            nearEdge(w, wp),
        inScene: wp => sceneReach(w, w.pos, wp).inside,
    };
    let stuckInARow = 0;
    /** The first waypoint the bot has not passed. */
    let at = 0;
    while (at < waypoints.length) {
        if (outOfTime(w)) return timedOut(w);
        const first = at;
        at = legEnd(w.pos, waypoints, at, r.stop, r.inScene);
        const wp = waypoints[at]!;
        if (r.shut.size > 0 && nearDoor(r.shut, wp) && chebyshev(w.pos, wp) <= DOOR_REACH) {
            const opened = yield* openAhead(w, r, at);
            if ('ok' in opened) return opened;
            at = opened.at;
            if (opened.through) continue;
        }
        const click = clickFor(w, r, first, at);
        if (!click) {
            yield* log(`walk: no click from (${w.pos.x}, ${w.pos.z}) keeps out of the Wilderness; routing again`);
            // A tick for a moving bot to get where it was going.
            yield* pause(w, 1);
            w.heading = undefined;
            return 'walked';
        }

        // Intermediate waypoints only need passing near; the last must honour the caller's
        // tolerance, or a tolerance under 2 could never be met. Near the Wilderness too: safeClick checks the next
        // click from short of a turn, and a leg made to stand on one reads a state that trails as stuck.
        const last = click.short === undefined && at === waypoints.length - 1;
        if (w.tame) noteClick(w.player, click.tile, ctx.state().tick);
        // The door this leg goes through: it looked open, or the leg would end before it.
        const ahead = doorOnLeg(w, r, first, at);
        const pass = last ? Math.min(WAYPOINT_PASS, tolerance) : WAYPOINT_PASS;
        const leg = yield* walkLeg(w, click.tile, pass, w.pos, !!ahead && !standsOpen(w, ahead));
        // Stuck legs move the bot too: the next leg and the route's progress are judged from here.
        w.pos = leg.pos;
        // Also after a leg that read as stuck: a state that trails may not show the bot moving yet.
        w.heading = chebyshev(w.pos, click.tile) > 0 ? click.tile : undefined;
        if (chebyshev(w.pos, target) <= tolerance || isDone(w)) return { ok: true, message: 'Arrived' };
        if (leg.status === 'replan') return 'replan';
        if (leg.status === 'stuck' && ahead && (yield* shutAgain(w, r, ahead, waypoints[at]!))) {
            at = first;
            stuckInARow = 0;
            continue;
        }
        if (isDone(w)) return { ok: true, message: 'Arrived' };
        if (leg.status !== 'stuck') stuckInARow = 0;
        else if (++stuckInARow >= STUCK_WAYPOINTS) {
            const opened = yield* tryOpenDoor(w);
            if (w.noBlade) return noBladeFailure(w, w.noBlade);
            if (isDone(w)) return { ok: true, message: 'Arrived' };
            if (!opened) return 'walked';
            // The way on is judged from where the open left the bot: a gate walks it through.
            w.pos = standing(w);
            return 'replan';
        }
        // A leg that ran out of ticks still moving (walking, not running) has not passed its waypoint: going on
        // past it would skip a turn a leg has to stop at. The last one is left for a new route.
        if (click.short !== undefined) at = click.short;
        else if (leg.status !== 'progress' || last) at++;
    }
    return 'walked';
}

/** Where the bot stands now. */
const standing = (w: Walk): Point => {
    const p = w.ctx.state().player;
    return p ? posOf(p) : w.pos;
};

/**
 * The door of the route that the leg from waypoint `first` to waypoint `at` goes through. One out of the client's scene is
 * not what stops a click.
 */
function doorOnLeg(w: Walk, r: RouteWalk, first: number, at: number): DoorInfo | undefined {
    const line = [r.waypoints[first - 1] ?? r.start, ...r.waypoints.slice(first, at + 1)];
    return r.doors.find(
        d => mayReturn(w, d) && d.shape === 0 && r.inScene(d) && crossesDoorway(d, line, w.pos, r.waypoints[at]!),
    );
}

/**
 * After a leg stuck on the way to `wp`: true when it stopped before a door it took for open, which was somebody else's
 * passage. The bot then stands by the door, shut again, for the walk to open.
 */
function* shutAgain(w: Walk, r: RouteWalk, door: DoorInfo, wp: Point): Op<boolean> {
    if (standsOpen(w, door) || (!w.refused && seenOpen(w.ctx.state(), door))) return false;
    if (doorSide(door, w.pos) === doorSide(door, wp)) return false;
    const back = yield* backTo(w, door);
    w.pos = standing(w);
    w.heading = undefined;
    if (!back) return false;
    yield* log(`walk: the door at (${door.x}, ${door.z}) was open for somebody else; opening it again`);
    r.shut.add(tileKey(door));
    return true;
}

/**
 * Opens the route's door by waypoint `at`, and says the waypoint to go on to; `through` when the door walked the bot past
 * some of them (walkedThrough). A result ends the walk.
 */
function* openAhead(w: Walk, r: RouteWalk, at: number): Op<WalkResult | { at: number; through: boolean }> {
    const { waypoints, stop, inScene } = r;
    const from = standing(w);
    const opened = yield* openDoorBy(w, r.doors, r.shut, waypoints[at]!);
    if (w.noBlade) return noBladeFailure(w, w.noBlade);
    if (isDone(w)) return { ok: true, message: 'Arrived' };
    const door = opened === 'already-open' ? undefined : opened;
    if (door) {
        // A click beyond the door goes out at once. One on this side waits to see whether the door walks the
        // bot through, as it would walk it back.
        const next = waypoints[legEnd(standing(w), waypoints, at, stop, inScene)]!;
        if (doorSide(door, next) === doorSide(door, from)) yield* pause(w, 1);
    }
    const here = w.ctx.state().player;
    if (!opened || !here) return { at, through: false };
    w.pos = posOf(here);
    if (door && walkedThrough(door, from, w.pos, [r.start, ...waypoints])) {
        const ahead = pastDoor(waypoints, at, door, w.pos);
        if (at < ahead) return { at: ahead, through: true };
    }
    // With the door open the leg may go on through it, and a click on the tile the bot stands on costs a tick.
    return { at: legEnd(w.pos, waypoints, at, stop, inScene), through: false };
}

/**
 * The tile to click for the leg from waypoint `first` to waypoint `at`: the waypoint, or near the Wilderness, where the
 * client's own way to it may not be the route's, a tile short of it (safeClick) with `short`, the waypoint the bot is
 * then heading for. Undefined when no click keeps out.
 */
function clickFor(
    w: Walk,
    { waypoints, inScene }: RouteWalk,
    first: number,
    at: number,
): { tile: Point; short?: number } | undefined {
    const wp = waypoints[at]!;
    const { pos, heading } = w;
    if (chebyshev(pos, wp) === 0 || ![pos, wp, heading ?? pos].some(p => nearEdge(w, p))) return { tile: wp };
    // A bot stopped on its last click is where it shows. A moving one is ahead of or behind it.
    const origins = heading ? [pos, w.before ?? pos, heading, ...aheadOf(w, pos, heading)] : [pos];
    const safe = safeClick(w, [pos, ...waypoints.slice(first, at + 1)], origins, inScene);
    if (!safe) return undefined;
    return chebyshev(safe.tile, wp) > 0 ? { tile: safe.tile, short: first + safe.passed } : { tile: wp };
}
