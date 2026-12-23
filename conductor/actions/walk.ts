// Ported from sdk/actions.ts walkTo @ df3d8888a, with walkStepToward, waitForMovementComplete,
// openDoorAt, tryOpenBlockingDoor and walkAdjacentTo from sdk/actions-helpers.ts @ 4c2069cc0.
// Differences from bot.walkTo:
// - Routes come from `ctx.pathfinder` (default `collisionPaths`, the SDK's collision data as
//   sdk.findPath reads it), so a unit test supplies its own.
// - A door given up on (out of reach three times, a web not cut) is routed around for the rest of this walk
//   only; one found locked is routed around by every later walk of the process for LOCKED_DOOR_TTL_TICKS (lockedDoors in walk/doors.ts). Upstream blocks
//   either for 30 s of wall clock across the SDK session.
// - No death check and no dismissBlockingUI: the death guard ends the run (cancelling the walk), and the
//   dialog and interface guards clear what would block it.
// - Waits are ticks (openDoorAt's 8 s wait is DOOR_OPEN_TICKS); there is no movement wall-clock failsafe,
//   as the engine ends a run whose client stops publishing ticks.
// - The whole walk has a tick budget (walkBudgetTicks, from the first route's length), where upstream has
//   50 route queries and a 120 s wall-clock timeout, and refuses to walk on stale state; past it the walk
//   ends `timeout` where it stands, and walking again carries on from there. Inside a task step the budget is also capped to the step's ticks left
//   less `reserveTicks`, so a step that walks never overruns its own budget; with none left it is `no-time`.
// - A door open the client refuses to send fails that attempt at once instead of waiting for nothing.
// - A walk just after a login waits for the skill levels before it plans (LEVELS_WAIT_TICKS).
// - A walk from outside the Wilderness (the surface one, or the Edgeville dungeon's) to a destination outside it
//   keeps out of it: where the shortest route crosses it the way round is walked, and with none it is `no-path`;
//   near its edge a click is sent only where the client's own way to it stays out
//   (walk/plane.ts safeClick). Upstream walks whatever the pathfinder returns.
// - A closed slashable web (SLASH_WEBS in paths.ts, the Varrock Sewers one among them) is a door the route may cross:
//   the walk sends Slash on it (the server needs a slash weapon wielded) and repeats on "You fail to cut
//   through it." up to WEB_SLASH_ATTEMPTS times; upstream has no web handling and fails `no-path`.
// - On a raised section of an agility course, or inside the Gnome Stronghold's fence with a destination outside
//   it, the ground pathfinder has no route out, so the walk first crosses the course's obstacles forward to the
//   ground, or walks to the gate and passes it outward (leaveEnclosure); upstream fails `no-path`.
// - A spellbook teleport (teleport.ts TELEPORTS) is a hop of the plan, priced as SPELL_CAST_TICKS plus the way on from its
//   landing and cast only when the account holds the runes and has the level and it saves SPELL_MIN_SAVING_TICKS
//   (planRoute, spellWay in walk/hops.ts), or, on a route, by a bank for its runes (fetchWay); upstream never casts.
// - A walk is planned over the world index's graph (lib/walk-graph.ts planWay) before it is walked: a destination on
//   another plane (a level above or below, or underground at z >= 6400) is reached through the level connectors of
//   lib/connectors.ts (staircases, ladders), used with the climb op, and a way on any plane through the moves the
//   graph has (scripted moves, teleports, agility shortcuts priced at the bot's level, gate jumps) made with the
//   cross op, or through a bank detour for an obj a move needs; upstream has none of them and fails `no-path` or
//   walks round. The walk keeps one tick budget across the legs and the hops.
// - A waypoint beyond the client's 104x104 scene is walked as hops ending inside it (walkLeg), where upstream sends
//   it whole and the client clamps it to the scene's edge.
// This file holds walkTo and the ways out of an enclosure (leaveEnclosure); the rest is in walk/: hops.ts (the plan
// over the graph and its hops), plane.ts (the walk on one plane: routes, legs, budget), doors.ts (doors, gates, webs,
// the toll, the locked-door memory, and the Walk state and leg send and wait that plane.ts uses too).
import { log, type Op, ticks } from '../core/op';
import { chebyshev, type Tile, UNDERGROUND_Z } from '../lib/connectors';
import type { ActionContext } from './context';
import { courseSectionOf, leaveCourse } from './course';
import { GATE_ATTEMPT_TICKS, GATE_STAND_TOLERANCE, GNOME_GATE, insideFence, passGate } from './gate';
import { collisionPaths, type Pathfinder } from './paths';
import { failedLeg, hasWay, walkRoute } from './walk/hops';
import { type WalkOptions, type WalkResult, WALK_RESERVE_TICKS, WALK_TOLERANCE, walkOnPlane } from './walk/plane';
import { posOf } from './walk/doors';

export {
    FETCH_MIN_SAVING_TICKS,
    HOP_REPEAT_LIMIT,
    MAX_FALLS,
    NO_PROGRESS_TICKS,
    MAX_SILENT_CASTS,
    SPELL_CAST_TICKS,
    SPELL_MIN_SAVING_TICKS,
    walkAccount,
} from './walk/hops';
export {
    HOP_TILES,
    npcTiles,
    ROUTE_TOO_LONG,
    timedOutAdvancing,
    WALK_BASE_TICKS,
    WALK_MAX_TICKS,
    WALK_RESERVE_TICKS,
    WALK_TICKS_PER_TILE,
    WALK_TOLERANCE,
    walkBudgetTicks,
    type WalkOptions,
    type WalkResult,
} from './walk/plane';
export {
    clearLockedDoors,
    DOOR_OPEN_TICKS,
    INTERIM_REASON,
    LOCKED_DOOR_TTL_TICKS,
    WEB_SLASH_ATTEMPTS,
} from './walk/doors';

/** Open clicks of the outward pass of the Gnome Stronghold gate (no dialog starts from inside, so one rarely repeats). */
const GATE_OUT_ATTEMPTS = 2;
/** The worst case of that pass, in ticks, which a walk keeps back for it. */
export const GATE_OUT_TICKS = GATE_OUT_ATTEMPTS * GATE_ATTEMPT_TICKS;

/** The most ticks a walk waits after a login for the skill levels to arrive before it plans without them. */
export const LEVELS_WAIT_TICKS = 5;

/** Whether the client has yet to hear the account's levels: every skill still reads 0 just after a login. */
const levelsPending = (skills: readonly { baseLevel: number }[]) =>
    skills.length > 0 && skills.every(k => k.baseLevel === 0);

/**
 * Walks to within `tolerance` tiles of (x, z), opening the doors and gates on the way. The way is planned over the
 * world index's graph (walkRoute): when it changes plane (to the destination's level, `WalkOptions.level` or its
 * default) the walk goes to the staircase or ladder of lib/connectors.ts that leads there and climbs it (`climb`);
 * when it is shorter through a move (a scripted move, a teleport, a shortcut, a gate jump) the walk goes to the
 * move's approach and makes it (`cross`); when a move needs an obj the bot does not carry and the bank holds one
 * (ActionContext.bank) it may go to a bank first; and after each it plans again from where it landed. A way with no
 * hop is walked on the plane (`walkOnPlane`). `no-connector` is no way leading to another plane; `climb-failed` a
 * climb that did not change the plane (the loc missing, refused or out of reach); `cross-failed` no way left once
 * the moves refused on the way are given up on. The one tick budget covers the legs and the hops, and a `timeout`
 * in the middle (`advancing`) is carried on by walking again.
 *
 * `no-progress` is a run's walks to this target whose net distance to it (or plane change, or made move) has not
 * improved for NO_PROGRESS_TICKS: a bounce nothing else catches; the record clears on arrival, a new target or an idle gap.
 *
 * `no-blade` is a slashable web on the route and no slash weapon wielded: final, do not retry.
 *
 * Just after a login, with every skill level still 0, it first waits for them (LEVELS_WAIT_TICKS at most).
 *
 * Spends coins: a route through the Al Kharid toll gate pays its toll (TOLL_FEE, 10 coins) on each crossing,
 * automatically; with fewer coins the route goes round the gate instead. A move that takes an obj (a Shantay pass)
 * spends it, and a bank detour withdraws what the way on needs.
 */
export function* walkTo(
    ctx: ActionContext,
    x: number,
    z: number,
    tolerance = WALK_TOLERANCE,
    opts: WalkOptions = {},
): Op<WalkResult> {
    const p = ctx.state().player;
    // The inner walk reports a missing player or bad coordinates.
    if (!p || !Number.isFinite(x) || !Number.isFinite(z)) return yield* walkOnPlane(ctx, x, z, tolerance, opts);
    // The plan is made from the levels (lock picks, shortcuts, guild doors): without them a way there reads as none.
    for (let i = 0; i < LEVELS_WAIT_TICKS && levelsPending(ctx.state().skills); i++) yield* ticks(1);
    const left = yield* leaveEnclosure(ctx, x, z, opts);
    if (left) return left;
    // Where the bot stands once out: leaving a course section changes its level.
    const now = ctx.state().player ?? p;
    const level =
        opts.level ?? settledLevel(ctx, { level: now.level, x: now.worldX, z: now.worldZ }, x, z, tolerance, opts.met);
    const r = yield* walkRoute(ctx, { level, x, z }, tolerance, opts);
    if (r.ok) settledLevels.delete(ctx);
    return r;
}

/**
 * The level a run's walks to a target are going to when the caller names none, from the first of them until one arrives
 * or the target changes. A walk whose ticks run out on a floor of its way (up the Wizards' Guild stairs to its portal)
 * is carried on by the next, which must not take that floor for the destination's. A run is one ctx.
 */
const settledLevels = new WeakMap<object, Tile>();

function settledLevel(
    ctx: ActionContext,
    here: Tile,
    x: number,
    z: number,
    tolerance: number,
    met?: Iterable<string>,
): number {
    const kept = settledLevels.get(ctx);
    if (kept?.x === x && kept.z === z) return kept.level;
    const level = defaultLevel(ctx, here, x, z, tolerance, met);
    settledLevels.set(ctx, { level, x, z });
    return level;
}

/**
 * The bot's own level; the ground when the destination is across the surface/underground divide, or when the bot is on
 * an upper floor with no way to it there and the ground has one (a run that starts where another was cut short).
 */
export function defaultLevel(
    ctx: ActionContext,
    here: Tile,
    x: number,
    z: number,
    tolerance: number,
    met?: Iterable<string>,
): number {
    if (z >= UNDERGROUND_Z !== here.z >= UNDERGROUND_Z) return 0;
    if (here.level === 0 || z >= UNDERGROUND_Z) return here.level;
    // The pathfinder first: it reaches rooms the graph does not know.
    const path = (ctx.pathfinder ?? collisionPaths).findPath(here, { x, z }, []);
    const end = path.success ? path.waypoints.at(-1) : undefined;
    if (end && chebyshev(end, { x, z }) <= tolerance) return here.level;
    // The ground before the same floor of some other building, which the graph reaches by its stairs.
    return hasWay(ctx, { level: 0, x, z }, tolerance, met) ? 0 : here.level;
}

/**
 * Gets the bot out of where the ground pathfinder has no route from, before a walk to (x, z) starts, and
 * returns nothing when there is nothing to do (every ordinary walk) or when the bot is out. A failure is
 * `stuck` (`timeout`, advancing, when the walk to the gate ran out of ticks nearer it).
 */
function* leaveEnclosure(ctx: ActionContext, x: number, z: number, opts: WalkOptions): Op<WalkResult | undefined> {
    const early = yield* leaveCourseSection(ctx, x, z, opts);
    if (early) return early;
    return yield* leaveGnomeStronghold(ctx, x, z, opts);
}

/** On a raised obstacle section of an agility course (a run that ended mid-course): crosses its obstacles on to the ground (course.ts `leaveCourse`). */
function* leaveCourseSection(ctx: ActionContext, x: number, z: number, opts: WalkOptions): Op<WalkResult | undefined> {
    if (!courseSectionOf(ctx.state())) return undefined;
    const r = yield* leaveCourse(ctx, opts.reserveTicks ?? WALK_RESERVE_TICKS);
    if (r.ok) return undefined;
    return {
        ok: false,
        reason: r.reason === 'no-time' ? 'no-time' : 'stuck',
        message: `Could not leave the agility course to walk to (${x}, ${z}): ${r.message}`,
    };
}

/**
 * Inside the Gnome Stronghold's fence with a destination outside it: walks to the gate's inside stand tile and
 * passes the gate outward (gate.ts `passGate`); the fence is closed all round, so the pathfinder finds no route
 * out. The inward direction is the travel task's `gnome-gate` step.
 */
function* leaveGnomeStronghold(
    ctx: ActionContext,
    x: number,
    z: number,
    opts: WalkOptions,
): Op<WalkResult | undefined> {
    const reserve = opts.reserveTicks ?? WALK_RESERVE_TICKS;
    const p = ctx.state().player;
    const g = GNOME_GATE;
    const b = g.bounds;
    if (!p || p.level !== 0 || z >= UNDERGROUND_Z) return undefined;
    // The bounds box first: the fence fill (cached) is only worth asking about near the Stronghold.
    const inBox = (px: number, pz: number) => px >= b.minX && px <= b.maxX && pz >= b.minZ && pz <= b.maxZ;
    if (!inBox(p.worldX, p.worldZ)) return undefined;
    const paths = ctx.pathfinder ?? collisionPaths;
    if (!insideFence(paths, g, p.worldX, p.worldZ)) return undefined;
    // A destination tile blocked by a tree, booth or loc is outside the fill, so a tile next to the fill counts too.
    if (inBox(x, z) && nearFill(paths, g, x, z)) return undefined;

    const what = `the Gnome Stronghold gate to walk to (${x}, ${z})`;
    const stand = g.innerStand;
    const before = chebyshev(posOf(p), stand);
    const walked = yield* walkOnPlane(ctx, stand.x, stand.z, GATE_STAND_TOLERANCE, {
        maxTicks: opts.maxTicks,
        reserveTicks: reserve + GATE_OUT_TICKS,
        met: opts.met,
    });
    if (!walked.ok) {
        const now = ctx.state().player;
        const nearer = !!now && chebyshev(posOf(now), stand) < before;
        return failedLeg(walked, nearer, `walking to ${what}: `);
    }
    const left = ctx.stepTicksLeft();
    if (left !== undefined && left < GATE_OUT_TICKS + reserve)
        return { ok: false, reason: 'no-time', message: `No time to pass ${what}: ${left} ticks left` };
    const through = yield* passGate(ctx, g, 'out', GATE_OUT_ATTEMPTS);
    if (!through.ok) return { ok: false, reason: 'stuck', message: `Could not pass ${what}: ${through.message}` };
    yield* log('walk: passed the Gnome Stronghold gate outward');
    return undefined;
}

/** The tile is in the gate's fence fill or within one tile (Chebyshev) of it. */
function nearFill(paths: Pathfinder, g: typeof GNOME_GATE, x: number, z: number): boolean {
    for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++) if (insideFence(paths, g, x + dx, z + dz)) return true;
    return false;
}
