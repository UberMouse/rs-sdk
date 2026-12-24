import { z } from 'zod/v4';
import { GATE_MAX_TICKS, GNOME_GATE, insideFence, passGate } from '../actions/gate';
import { collisionPaths } from '../actions/paths';
import { timedOutAdvancing, WALK_MAX_TICKS, walkTo, type WalkResult } from '../actions/walk';
import { log, ticks, wait } from '../core/op';
import { COMBAT_FLAG_TICKS } from '../lib/combat-flag';
import { WALK_FAIL_LIMIT } from '../lib/area';
import { chebyshev } from '../lib/connectors';
import { foodCount, isAttacked } from '../lib/interrupts';
import { FLICK_PRAYERS, prayerFlickGuard } from '../lib/prayer-flick';
import { praysThrough } from '../lib/settle-protect';
import { FINAL_WALK_FAILURES } from '../lib/spot';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { CastRuleSchema } from '../lib/cast-rule';
import { isInWilderness, squareReachesWilderness, WILDERNESS_MIN_FOOD, wildernessFoodRefusal } from '../lib/wilderness';

/** A far trip is many walks of WALK_MAX_TICKS; one step is one walk, so the step budget covers a walk and a gate. */
const STEP_TIMEOUT_MS = 180_000;
/** Loops (a tick each) `flee` waits at the destination, with no prayer against the attacker, for the fight to end before it fails. */
const FLEE_SETTLE_LOOPS = 15;
const GATE_FAILS = failStreak({ name: 'gateFails', limit: WALK_FAIL_LIMIT, worstTicks: GATE_MAX_TICKS });
const WALK_FAILS = failStreak({ name: 'walkFails', limit: WALK_FAIL_LIMIT, worstTicks: WALK_MAX_TICKS });
/** The most ticks a settled combat flag (lib/combat-flag.ts, no target) holds after a hit, and one for the tick it
 * drops on. A flag with a target can outlast it: the wait then ends at this bound. */
const FLAG_WAIT_TICKS = COMBAT_FLAG_TICKS + 1;
/** Waits for the flag in one run: one cut short by an attack is waited again after the fight, up to this many. */
const FLAG_WAITS = 3;
// The fight-at-destination wait is a hand-written count of one-tick loops.
// Hits that cost no HP can cut every flag wait, so the waits and the fights between them are one silent stretch.
const SILENT = [WALK_FAILS, GATE_FAILS, FLAG_WAITS * (FLAG_WAIT_TICKS + FLEE_SETTLE_LOOPS)];
/** How close a user waypoint must be passed. */
const WAYPOINT_TOLERANCE = 4;
/** Standing this close to the gate's stand tile the gate is opened. */
const GATE_STAND_TOLERANCE = 2;

const Point = z.object({
    x: z.number().describe('World tile x coordinate.'),
    z: z.number().describe('World tile z coordinate (north).'),
});
const Params = z.object({
    to: Point.extend({
        level: z
            .number()
            .int()
            .optional()
            .describe(
                "The floor. Default: the bot's own at the run's first walk there; 0 across the surface/underground divide, or from an upper floor with no way there when the ground has one.",
            ),
    }).describe('The destination.'),
    met: z
        .array(z.string())
        .default([])
        .describe(
            'Requirement tokens the plan knows the account meets that the state does not show, for every walk of the trip ' +
                '(e.g. `quest:priestperil>=4` for the Priest in Peril temple door, which the walk plans through only with it); ' +
                'the same tokens as `met` on a spot (lib/spot.ts).',
        ),
    tolerance: z
        .number()
        .int()
        .min(0)
        .default(3)
        .describe('Tiles from `to` that count as arrived (0: the tile itself).'),
    waypoints: z
        .array(Point)
        .default([])
        .describe(
            'Points to pass in order before `to`: to keep to a safe road (e.g. north of z 3240 past the Draynor dark ' +
                'wizards), or to cross a stretch the route finder cannot.',
        ),
    flee: z
        .boolean()
        .default(false)
        .describe(
            'Run from a fight: the task may start in combat (every other task refuses to) and is done only once nothing ' +
                'attacks it at `to`. At low HP with no food held it keeps walking to `to` ' +
                '(in a fight or not) instead of failing or resting in place; HP regenerates or is banked there.',
        ),
    flick: z
        .enum(FLICK_PRAYERS)
        .optional()
        .describe(
            'A protection prayer the bot has on, flicked on the way so that it drains no points (the `prayer` task switches it on before and off after).',
        ),
    wilderness: z
        .boolean()
        .default(false)
        .describe(
            'Opt in to the Wilderness: `to` and the waypoints may lie in it, and the Wilderness guard stands down (death still ends the run).',
        ),
    spells: CastRuleSchema.default(false).describe(
        'Let the walk cast a spellbook teleport (Lumbridge, Varrock, ...) when it saves a long walk. It spends law and other runes a plan may need later, so set it only when none are carried for another purpose.',
    ),
    minFood: z
        .number()
        .int()
        .min(0)
        .default(WILDERNESS_MIN_FOOD)
        .describe(
            'Food items (anything with an Eat option) a `wilderness` run must carry to start; at least 1 whatever this is set to. ' +
                'A `flee` from inside the Wilderness to a `to` outside it needs none.',
        ),
});

type TravelParams = z.infer<typeof Params>;
interface TravelMemory {
    /** Index of the next user waypoint to reach. */
    nextWaypoint: number;
    /** The wait for the combat flag is over: it dropped, timed out or was cut FLAG_WAITS times. */
    waited: boolean;
    /** Loops under attack at the destination, over the walks back to it as well: auto-retaliate drags the bot off it. */
    underFire: number;
}
type Ctx = TaskContext<TravelParams, TravelMemory>;

const here = (ctx: Ctx) => ctx.state().player;
/**
 * Tiles to (x, z) in the metric walkTo's tolerance uses (Chebyshev). ctx.distanceTo is Euclidean: at
 * (3189,3428) the point (3188,3425) is 3.16 away, outside a tolerance of 3 that walkTo calls "Already
 * at destination", so the walk step returned at once and spun without a tick until the watchdog.
 */
const tilesTo = (ctx: Ctx, x: number, tz: number) => {
    const p = here(ctx);
    return p ? chebyshev({ x: p.worldX, z: p.worldZ }, { x, z: tz }) : Infinity;
};
/**
 * The Gnome Stronghold's interior is fenced all round (gnomefence locs); the only way in is the gate,
 * which the pathfinder cannot route through, so a destination inside it from outside goes via the gate.
 */
const inFence = (ctx: Ctx, x: number, tz: number) => insideFence(ctx.pathfinder ?? collisionPaths, GNOME_GATE, x, tz);
const insideStronghold = (ctx: Ctx) => {
    const p = here(ctx);
    return !!p && inFence(ctx, p.worldX, p.worldZ);
};
/** The gate stands between the bot and `to`. */
const needsGnomeGate = (ctx: Ctx) => {
    const { to } = ctx.params;
    return !!here(ctx) && (to.level ?? 0) === 0 && inFence(ctx, to.x, to.z) && !insideStronghold(ctx);
};
/** Close enough to the gate's stand tile to open it. */
const atGnomeGate = (ctx: Ctx) =>
    !!here(ctx) && tilesTo(ctx, GNOME_GATE.stand.x, GNOME_GATE.stand.z) <= GATE_STAND_TOLERANCE;
/** Within tolerance of `to`, and not still outside a fence that `to` is inside. */
const arrived = (ctx: Ctx) => {
    const p = here(ctx);
    const { to, tolerance } = ctx.params;
    return (
        !!p &&
        tilesTo(ctx, to.x, to.z) <= tolerance &&
        (to.level === undefined || p.level === to.level) &&
        !needsGnomeGate(ctx)
    );
};
/**
 * Something is still attacking: the inCombat flag alone holds up to COMBAT_FLAG_TICKS after the last hit, longer than
 * FLEE_SETTLE_LOOPS.
 */
const fighting = (ctx: Ctx) => isAttacked(ctx.state());
const waypointsLeft = (ctx: Ctx) => ctx.params.waypoints.slice(ctx.memory.nextWaypoint);

// No underAttackGuard on purpose: the bot outwalks an aggressive monster, which a fight guard would turn
// into a failed run. Without `flee`, no food, low HP and an attacker fail the run in the shared low-hp guard.
export default defineTask({
    name: 'travel',
    description:
        'Walks to `to`, through `waypoints` first. Uses walkTo, so it opens the doors and gates on its route and ' +
        'climbs the stairs, ladders and trapdoors in the connectors table of known shortcuts, quest dungeons included. ' +
        `A destination inside the Gnome Stronghold goes via its gate at ${GNOME_GATE.loc.x},${GNOME_GATE.loc.z}, opened here. ` +
        'Far trips take several walks. Attacks do not stop the walk, so ' +
        "monsters en route cost HP, not the run; it eats held food at low HP, and with none the engine's low-HP guard, which ends the " +
        'run when HP is low, fails it when low in a fight or still losing HP (except with `flee`); death still ends it. Done within `tolerance` of `to` (with ' +
        `\`flee\`, once nothing attacks there, or behind a protection prayer that the bot can have on; failing if still attacked after ${FLEE_SETTLE_LOOPS} ticks with none). Fails where ` +
        `the route breaks: no path, a locked gate, or ${WALK_FAIL_LIMIT} failed walks in a row. Never enters the ` +
        'Wilderness unless `wilderness: true`.',
    rules: [
        `A \`flee\` run at \`to\` with the combat flag still up waits up to ${FLAG_WAIT_TICKS} ticks for it to drop; a wait cut by an attack is waited again after the fight, ${FLAG_WAITS} waits at most.`,
        'Without `wilderness: true`, `to` and every waypoint must lie outside the Wilderness.',
        'The walk stays on foot unless `spells: true` or the running plan sets `spells`; a cast spends runes (law runes above all) and is never made while the pack holds an item the teleport deletes.',
    ],
    spots: [
        "The Gnome Stronghold's agility course start is {x:2474,z:3436}; the route from Lumbridge (about 700 tiles) " +
            'crosses White Wolf Mountain, where wolves attack and cost HP.',
        "The connectors cover the quest dungeons: the Paterdomus mausoleum, the Tree Gnome Village cellar and Glarial's tomb (its ladder out only: a pebble move enters it).",
        'On any long trip carry food (a dozen or more): monsters en route cost HP.',
        'Wilderness agility course door {x:2998,z:3915} from Edgeville, with `wilderness: true`; skeletons and wolves en ' +
            'route cost HP. Carry only food and no valuables: a PvP or skeleton death loses the inventory.',
    ],
    params: Params,
    memory: (): TravelMemory => ({ nextWaypoint: 0, waited: false, underFire: 0 }),
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,
    startInCombat: params => params.flee,
    guardsFor: p => (p.flick ? [prayerFlickGuard(p.flick, p, p.flick, { reattack: () => false })] : []),
    allowWilderness: params => params.wilderness,
    // A way that leads out is the way out, but not one with a waypoint in there: it would lead back in.
    whenAttacked: ({ to, waypoints }) =>
        [{ level: 0, ...to }, ...waypoints].some(p => isInWilderness(to.level ?? 0, p.x, p.z)) ? 'ends' : 'goes-on',
    // Walking away is the answer to low HP when fleeing: at low HP with no food the low-hp guard neither ends the run nor rests in place.
    keepGoingWithoutFood: params => params.flee,

    preflight(ctx) {
        const { to, waypoints, wilderness, minFood } = ctx.params;
        if (!wilderness) {
            for (const p of [to, ...waypoints])
                if (squareReachesWilderness(p.x, p.z, 0))
                    return `(${p.x},${p.z}) is in the Wilderness (set wilderness: true)`;
            return null;
        }
        // A flee from inside the Wilderness to a point outside it is the way out: refusing it for lack of food would leave
        // the bot there.
        const p = ctx.state().player;
        const leaving = !!p && isInWilderness(p.level, p.worldX, p.worldZ) && !squareReachesWilderness(to.x, to.z, 0);
        if (ctx.params.flee && leaving) return null;
        return wildernessFoodRefusal(foodCount(ctx.state()), minFood, 'a Wilderness trip');
    },

    steps: [
        {
            // A flee done with the combat flag still up: a plan whose `inCombat` still holds for the bot's own fight would
            // choose it again, and it would end done at once in the same state, which the plan reads as nothing left to
            // do. Wait for the flag first: a fight of its own ends with it.
            name: 'flag-at-destination',
            when: ctx =>
                ctx.params.flee && !ctx.memory.waited && arrived(ctx) && !fighting(ctx) && !!here(ctx)?.combat.inCombat,
            *run(ctx) {
                ctx.memory.underFire = 0;
                yield* log('at the destination with the combat flag still up: waiting for it to drop');
                const w = yield* wait('combat-flag', s => !s.player?.combat.inCombat || isAttacked(s), FLAG_WAIT_TICKS);
                // A counter, not a streak: the step stops applying during the fight, which would reset a streak.
                if (isAttacked(w.state) && ctx.counter('flagWaitsCut').add() < FLAG_WAITS) return;
                ctx.memory.waited = true;
            },
        },
        {
            name: 'arrived',
            when: ctx => arrived(ctx) && !(ctx.params.flee && fighting(ctx)),
            run: ctx => ({
                done: `arrived within ${ctx.params.tolerance} tiles of (${ctx.params.to.x},${ctx.params.to.z})`,
            }),
        },
        {
            // Arrived with the attacker still on the bot. One it can pray against is the engine's to wait out behind the
            // prayer (lib/settle-protect.ts), and a plan gets the bot away from it (plan/escape.ts). Else it waits here for the fight to end.
            name: 'fight-at-destination',
            when: ctx => arrived(ctx) && ctx.params.flee && fighting(ctx),
            *run(ctx) {
                if (praysThrough(ctx.state()))
                    return {
                        done: `arrived at (${ctx.params.to.x},${ctx.params.to.z}) with the attacker still on the bot`,
                    };
                const waited = ++ctx.memory.underFire;
                if (waited === 1)
                    yield* log('arrived with the attacker still on the bot: waiting for the fight to end');
                if (waited >= FLEE_SETTLE_LOOPS)
                    return { fail: `still in combat at (${ctx.params.to.x},${ctx.params.to.z}) after fleeing there` };
                yield* ticks(1);
            },
        },
        {
            name: 'gnome-gate',
            when: ctx => waypointsLeft(ctx).length === 0 && needsGnomeGate(ctx) && atGnomeGate(ctx),
            *run(ctx) {
                const r = yield* passGate(ctx, GNOME_GATE);
                if (r.ok) {
                    GATE_FAILS.clear(ctx);
                    yield* log('passed the Gnome Stronghold gate');
                    return;
                }
                yield* log(`gate failed: ${r.message}`);
                return GATE_FAILS.missWith(ctx, `Gnome Stronghold gate: ${r.message}`);
            },
        },
        {
            name: 'walk',
            when: () => true,
            *run(ctx) {
                const { to } = ctx.params;
                const wp = waypointsLeft(ctx)[0];
                const gate = !wp && needsGnomeGate(ctx);
                const goal = wp ?? (gate ? GNOME_GATE.stand : to);
                const tolerance = wp ? WAYPOINT_TOLERANCE : gate ? GATE_STAND_TOLERANCE : ctx.params.tolerance;
                const before = tilesTo(ctx, goal.x, goal.z);
                const r: WalkResult = yield* walkTo(ctx, goal.x, goal.z, tolerance, {
                    ...(wp ? {} : { level: to.level }),
                    met: ctx.params.met,
                    spells: ctx.params.spells,
                });
                if (r.ok) {
                    WALK_FAILS.clear(ctx);
                    if (wp) ctx.memory.nextWaypoint++;
                    return;
                }
                if (timedOutAdvancing(r, before, tilesTo(ctx, goal.x, goal.z))) {
                    WALK_FAILS.clear(ctx);
                    return;
                }
                yield* log(`walk to (${goal.x},${goal.z}) failed (${r.reason}): ${r.message}`);
                if (FINAL_WALK_FAILURES.includes(r.reason))
                    return { fail: `can't travel to (${goal.x},${goal.z}): ${r.message}` };
                return WALK_FAILS.missWith(
                    ctx,
                    `${WALK_FAIL_LIMIT} walks in a row failed toward (${goal.x},${goal.z}); last: ${r.message}`,
                );
            },
        },
    ],
});
