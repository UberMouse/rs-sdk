// Ported from sdk/actions.ts walkTo @ df3d8888a, with walkStepToward, waitForMovementComplete, openDoorAt,
// tryOpenBlockingDoor and walkAdjacentTo from sdk/actions-helpers.ts @ 4c2069cc0.
//
// walkTo: a walk to a tile anywhere in the world. Here are its start (the levels after a login, the way out of an
// enclosure, the level it goes to); the rest is in walk/, each file using only those after it:
//   hops.ts          the walk hop by hop, and the table of hop kinds (climb, crossing, bank stop, cast)
//     way.ts         the plan over the world index's graph (lib/walk-graph.ts planWay: knows stairs, moves and exits)
//     spells.ts      the teleports of the plan; spell-hop.ts casts one
//     bank-hops.ts   the bank stops
//     progress.ts    noticing that a run's walks get nowhere
//     learned.ts     what the walk and the run gave up on; run-memory.ts keeps it, with the rest, from walk to walk
//   plane.ts         the walk on one plane
//     route.ts       its routes (paths.ts: one plane, doors only), round NPCs and the Wilderness
//     clicks.ts      what to click next
//     doors.ts       doors, gates, webs and the toll on the way; locked-doors.ts, doorways.ts
//     legs.ts        one click and the wait for it
//   contract.ts      the options, results and tick budget
import { log, type Op, ticks } from '../core/op';
import { chebyshev, type Tile, UNDERGROUND_Z } from '../lib/connectors';
import type { ActionContext } from './context';
import { courseSectionOf, leaveCourse } from './course';
import { GATE_ATTEMPT_TICKS, GATE_STAND_TOLERANCE, GNOME_GATE, insideFence, passGate } from './gate';
import { collisionPaths, type Pathfinder } from './paths';
import { failedLeg, WALK_RESERVE_TICKS, WALK_TOLERANCE, type WalkOptions, type WalkResult } from './walk/contract';
import { walkRoute } from './walk/hops';
import { posOf } from './walk/legs';
import { walkOnPlane } from './walk/plane';
import { runMemory } from './walk/run-memory';
import { hasWay } from './walk/way';

export {
    ROUTE_TOO_LONG,
    timedOutAdvancing,
    WALK_BASE_TICKS,
    WALK_MAX_TICKS,
    WALK_RESERVE_TICKS,
    WALK_TICKS_PER_TILE,
    walkBudgetTicks,
    type WalkOptions,
    type WalkResult,
} from './walk/contract';
export { DOOR_OPEN_TICKS, WEB_SLASH_ATTEMPTS } from './walk/doors';
export { MAX_FALLS } from './walk/hops';
export { HOP_TILES, INTERIM_REASON } from './walk/legs';
export { clearLockedDoors, LOCKED_DOOR_TTL_TICKS } from './walk/locked-doors';
export { HOP_REPEAT_LIMIT, NO_PROGRESS_TICKS } from './walk/progress';
export { npcTiles } from './walk/route';
export { MAX_SILENT_CASTS } from './walk/spell-hop';
export { FETCH_MIN_SAVING_TICKS, SPELL_CAST_TICKS, SPELL_MIN_SAVING_TICKS } from './walk/spells';
export { walkAccount } from './walk/way';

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
    if (r.ok) runMemory(ctx).settled = undefined;
    return r;
}

/**
 * `walkTo` to a thing the bot sees, or a tile beside one: on the floor the bot is on, as the client shows no other. Its
 * tile is often blocked, and walkTo without a floor then takes the ground below for the destination (`defaultLevel`).
 */
export function* walkToSeen(
    ctx: ActionContext,
    seen: { x: number; z: number },
    tolerance = WALK_TOLERANCE,
    opts: Omit<WalkOptions, 'level'> = {},
): Op<WalkResult> {
    return yield* walkTo(ctx, seen.x, seen.z, tolerance, { ...opts, level: ctx.state().player?.level });
}

/**
 * The level a run's walks to a target are going to when the caller names none, from the first of them until one arrives
 * or the target changes. A walk whose ticks run out on a floor of its way (up the Wizards' Guild stairs to its portal)
 * is carried on by the next, which must not take that floor for the destination's.
 */
function settledLevel(
    ctx: ActionContext,
    here: Tile,
    x: number,
    z: number,
    tolerance: number,
    met?: Iterable<string>,
): number {
    const run = runMemory(ctx);
    if (run.settled?.x === x && run.settled.z === z) return run.settled.level;
    const level = defaultLevel(ctx, here, x, z, tolerance, met);
    run.settled = { level, x, z };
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
    // Already there: the route is empty.
    if (chebyshev(here, { x, z }) <= tolerance) return here.level;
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
