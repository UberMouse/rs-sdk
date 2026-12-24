import { z } from 'zod/v4';
import { crossObstacle, nextObstacle, onCourseGround, spotOf } from '../actions/course';
import { COURSES, GNOME, type Course, type Obstacle, WILDERNESS } from '../actions/courses';
import { EAT_WAIT_TICKS } from '../actions/eat';
import { OBSTACLE_SETTLE_TICKS, OBSTACLE_WAIT_TICKS } from '../actions/obstacle';
import { timedOutAdvancing, walkToSeen } from '../actions/walk';
import { log, type Op, ticks } from '../core/op';
import { walkToArea, WALK_TO_AREA_SILENT_TICKS } from '../lib/area';
import { findFood, foodCount } from '../lib/interrupts';
import { eatStep } from '../lib/eat-step';
import { ATTACKED_OUTCOME, playerAttack } from '../lib/player-guard';
import { refuseSkillLevel } from '../lib/preflight';
import { gainedOne, lostOne } from '../lib/lost';
import { failStreak } from '../lib/streak';
import { hpBelow } from '../lib/threat';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';

import { failStreakTicks } from '../lib/stuck-window';
import { chebyshev, findSkill } from '../lib/util';

/** Consecutive obstacles that did not pay out (refused, no effect, not found) before the task fails. */
const OBSTACLE_FAIL_LIMIT = 6;
/** Falls or displacements (moved without XP) in a row: a failable course is expected to drop the bot now and then. */
const FALL_LIMIT = 10;
/**
 * Ticks to wait after a refusal, or with the obstacle's loc missing where it stands, before trying again: the
 * Wilderness ridge's door is taken out of the map for 3 ticks after a crossing from its north side.
 */
const RETRY_TICKS = 3;
const OBSTACLE_BUSY = /being used/i;
// worstTicks is one failed obstacle attempt: its wait and settle, and a refusal's retry pause. The walks toward a stand
// tile or a loc that count a miss are not in it: a walk that closes in moves the bot (visible), one that cannot ends
// `stuck` within tens of ticks (its legs stop after STOPPED_TICKS without a move), so the failed walks of one streak
// stay under the WALK_TO_AREA_SILENT_TICKS entry below.
const OBSTACLE_FAILS = failStreak({
    name: 'obstacleFails',
    limit: OBSTACLE_FAIL_LIMIT,
    worstTicks: OBSTACLE_WAIT_TICKS + OBSTACLE_SETTLE_TICKS + RETRY_TICKS,
    what: 'obstacles',
});
/**
 * Ticks the script of a failed obstacle still has to run after its message (the log's fall: delays, a swim, a
 * teleport) before the bot stands where the next obstacle is chosen from.
 */
const FALL_SETTLE_TICKS = 8;
/** The worst case of an obstacle after its stand walk: its send, wait and settle, and a fall's settle. */
const CROSS_TICKS = OBSTACLE_WAIT_TICKS + OBSTACLE_SETTLE_TICKS + 1 + FALL_SETTLE_TICKS;
const STEP_TIMEOUT_MS = 300_000;
/**
 * Eats between obstacles below this fraction of max HP (food in the inventory): the worst obstacle (the stones' lava, 22% of
 * max HP) and a skeleton's hits must not take a bot that eats at the low-HP guard's 50% under it mid-script, where a sent
 * eat is ignored (the bot is moved by the obstacle's script) and the guard then fails the run.
 */
const EAT_BELOW_FRACTION = 0.75;
/** Eats in a row that did nothing before the run fails. */
const EAT_FAIL_LIMIT = 3;
/** One failed eat: its wait (EAT_WAIT_TICKS). */
const EAT_FAILS = failStreak({ name: 'eatFails', limit: EAT_FAIL_LIMIT, worstTicks: EAT_WAIT_TICKS });
// The falls streak stays hand-written: falls reset on any obstacle that pays out. Its stretch is listed as ticks.
const SILENT = [OBSTACLE_FAILS, WALK_TO_AREA_SILENT_TICKS, failStreakTicks(FALL_LIMIT, CROSS_TICKS), EAT_FAILS];
/** Food a course's run needs to start with unless `minFood` says otherwise: the Wilderness course hurts and has no way out but its lap. */
const DEFAULT_MIN_FOOD = { gnome: 0, barbarian: 0, wilderness: 3 } as const;
/**
 * Food a lap of a closed course (the Wilderness) must start with, capped by `minFood`: at a lap's start with fewer the
 * bot leaves the compound and stops. An obstacle costs up to 22% of HP, so a lap begun on the last bite runs dry.
 */
const LAP_FOOD_RESERVE = 2;

const Params = z.object({
    course: z
        .enum(['gnome', 'barbarian', 'wilderness'])
        .default('gnome')
        .describe("The course to run; each one's start, XP and hazards are in `spots`."),
    laps: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('Stop after this many completed laps; omit to run until a `--until` stop.'),
    toLevel: z
        .number()
        .int()
        .min(2)
        .max(99)
        .optional()
        .describe('Stop at the next lap start once the base Agility level is at least this.'),
    leave: z
        .boolean()
        .default(false)
        .describe(
            "Only leave the Wilderness course's compound, from wherever in it the bot stands: the pit's ladder, then the gate. No lap; done once out.",
        ),
    minFood: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe(
            "Food items (anything with an Eat option) the bot must carry to start; the run stops at a lap's edge once " +
                `it is short (none left; on the Wilderness course, fewer than ${LAP_FOOD_RESERVE} or \`minFood\`, whichever ` +
                `is lower, at a lap's start). Default by course: ${Object.entries(DEFAULT_MIN_FOOD)
                    .map(([c, n]) => `${c} ${n}`)
                    .join(', ')}; on the Wilderness course it is at least 1.`,
        ),
});

type AgilityParams = z.infer<typeof Params>;
type Stop = 'attacked' | 'leave' | 'stop-laps' | 'stop-level' | 'out-of-food';
interface AgilityMemory {
    /** The stop step that is taking the bot out of a course's compound before it ends the run. */
    leaving?: Stop;
    /** Laps completed this run (the last obstacle crossed). */
    laps: number;
    /** The obstacle that last fell and has not been crossed since: tried again from anywhere its `retryFrom` says. */
    retry?: string;
}
type Ctx = TaskContext<AgilityParams, AgilityMemory>;

const courseOf = (ctx: Ctx): Course => COURSES[ctx.params.course];
const minFood = (params: AgilityParams): number => {
    const n = params.minFood ?? DEFAULT_MIN_FOOD[params.course];
    return params.course === 'wilderness' ? Math.max(1, n) : n;
};
/** Food the bot needs at a decision point to go on: the lap reserve at a lap start, any at all elsewhere. */
const foodNeeded = (ctx: Ctx, lapStart: boolean): number =>
    lapStart ? Math.min(LAP_FOOD_RESERVE, minFood(ctx.params)) : 1;
/** Tiles (Chebyshev, as a walk's tolerance counts) between the bot and a tile; Infinity without a player. */
const awayFrom = (ctx: Ctx, t: { x: number; z: number }): number => {
    const p = ctx.state().player;
    return p ? chebyshev({ x: p.worldX, z: p.worldZ }, t) : Infinity;
};
/** A finished Wilderness run leaves the bot in the Wilderness: say so in the done reason for the caller. */
const leaveNote = (ctx: Ctx): string =>
    ctx.params.course === 'wilderness' ? ' (still in the Wilderness: travel out now)' : '';
const nextOf = (ctx: Ctx): Obstacle | undefined => nextObstacle(courseOf(ctx), ctx.state(), ctx.memory.retry);

/** The bot is inside a compound it has to leave before the run ends. */
const enclosed = (ctx: Ctx): boolean => {
    const p = spotOf(ctx.state());
    return !!p && !!courseOf(ctx).closed?.inside(p);
};

/** The next obstacle starts a lap; the way in from outside a compound only counts from beside the course's start. */
function atLapStart(ctx: Ctx): boolean {
    const course = courseOf(ctx);
    const next = nextOf(ctx);
    if (!next?.lapStart) return false;
    if (!course.closed || enclosed(ctx)) return true;
    // By tile, not by the obstacle's `from`: the door's side also covers the wolf field a ridge fall lands in.
    const p = ctx.state().player;
    return !!p && awayFrom(ctx, course.start) <= course.start.radius && p.worldZ <= next.near.z;
}

/**
 * Out of food on a course that needs it, where it can stop: a closed course at a lap start, or with none left anywhere
 * outside its compound (a fall on the way in).
 */
function outOfFood(ctx: Ctx): boolean {
    if (minFood(ctx.params) === 0) return false;
    const { closed } = courseOf(ctx);
    const food = foodCount(ctx.state());
    if (closed && !atLapStart(ctx)) {
        const p = spotOf(ctx.state());
        return food === 0 && !!p && !closed.holds(p);
    }
    return food < foodNeeded(ctx, !!closed);
}

/** A stop: ends the run with `outcome`, after crossing out of the course's compound when the bot is inside it. */
const stopStep = (name: Stop, holds: (ctx: Ctx) => boolean, outcome: (ctx: Ctx) => Outcome) => ({
    name,
    when: (ctx: Ctx) => ctx.memory.leaving === name || holds(ctx),
    *run(ctx: Ctx): Op<Outcome> {
        const { closed } = courseOf(ctx);
        const p = spotOf(ctx.state());
        if (!closed || !p || !closed.holds(p)) return outcome(ctx);
        ctx.memory.leaving = name;
        if (heldLeaving(ctx)) {
            yield* ticks(1);
            return;
        }
        // The pit's ladder leads back inside.
        return yield* crossNext(ctx, closed.inside(p) ? closed.exit : (nextOf(ctx) ?? closed.exit));
    },
});

/** Held by a player on the way out: every walk and click is refused, and the walker would take the way for closed. */
const heldLeaving = (ctx: Ctx, s = ctx.state()): boolean =>
    ctx.memory.leaving === 'attacked' && playerAttack(ctx).note(s).held(s);

/** On the way out a walk ends with a hold, and once it is out: the walker opens the gate itself, and would turn back for its tile. */
function leavingCut(ctx: Ctx, s = ctx.state()): boolean {
    if (heldLeaving(ctx, s)) return true;
    const p = spotOf(s);
    return !!ctx.memory.leaving && !!p && !courseOf(ctx).closed?.holds(p);
}

/** How close to a ladder's stand tile the bot walks before climbing. */
const LADDER_STAND_RADIUS = 1;

/**
 * Walks to within `to.radius` of a tile before an obstacle, which starts on the bot's floor. Returns 'arrived' when there,
 * `{ fail }` past the failure limit, else nothing (a walk that ended short, closing in or counted as failed: the step runs
 * again).
 */
function* walkToward(ctx: Ctx, o: Obstacle, to: { x: number; z: number; radius: number }): Op<Outcome | 'arrived'> {
    const before = awayFrom(ctx, to);
    const w = yield* walkToSeen(ctx, to, to.radius, {
        reserveTicks: CROSS_TICKS,
        done: s => leavingCut(ctx, s),
    });
    if (leavingCut(ctx)) return;
    if (!w.ok && !timedOutAdvancing(w, before, awayFrom(ctx, to))) {
        yield* log(`${o.label}: walk to (${to.x},${to.z}) failed: ${w.message}`);
        return OBSTACLE_FAILS.miss(ctx, w.message);
    }
    // The walk ended short of the tile (a far walk is carried on next loop): the obstacle waits for it.
    return awayFrom(ctx, to) > to.radius ? undefined : 'arrived';
}

function* crossNext(ctx: Ctx, o: Obstacle): Op<Outcome> {
    // Some obstacles only work from one side: stand there first (the client would stop at the loc's nearest edge).
    // A ladder out of a pit is walked to likewise: a fall can land farther from it than the scan sees (the log's pit is 18 tiles off).
    const stand = o.stand ?? (o.ladder ? { ...o.ladder.stand, radius: LADDER_STAND_RADIUS } : undefined);
    const here = spotOf(ctx.state());
    const walkFirst = !!stand && (o.stand?.when === undefined || (!!here && o.stand.when(here)));
    if (stand && walkFirst && awayFrom(ctx, stand) > stand.radius) {
        const walked = yield* walkToward(ctx, o, stand);
        if (walked !== 'arrived') return walked;
    }
    const r = yield* crossObstacle(ctx, o);
    if (!r.ok && r.reason === 'not-found') {
        yield* log(r.message);
        // The loc is out of the scene's sight (a fall landed far from it): walk towards it, which is no failure while it closes in.
        if (awayFrom(ctx, o.near) > o.near.radius) {
            const walked = yield* walkToward(ctx, o, o.near);
            return walked === 'arrived' ? undefined : walked; // there: the next loop finds the loc
        }
        const missing = OBSTACLE_FAILS.missWith(ctx, `${o.label} not found ${OBSTACLE_FAIL_LIMIT} times in a row`);
        if (!missing) yield* ticks(RETRY_TICKS);
        return missing;
    }
    if (r.ok) {
        OBSTACLE_FAILS.clear(ctx);
        gainedOne(ctx);
        ctx.streak('falls').reset();
        // A ladder out of a pit is the way back to the obstacle that fell, not the retry itself.
        if (!o.ladder) ctx.memory.retry = undefined;
        if (o.lastOfLap) {
            ctx.memory.laps += 1;
            yield* log(`lap ${ctx.memory.laps} complete`);
        }
        return;
    }
    if (r.reason === 'cut') return;
    yield* log(`${o.label} failed (${r.reason}): ${r.message}`);
    // A fall or a move off the course is routed from where the bot lands; it is not a stuck obstacle.
    if (r.reason === 'fell' || r.reason === 'no-xp') {
        if (r.reason === 'fell') {
            ctx.memory.retry = o.label;
            yield* ticks(FALL_SETTLE_TICKS);
        }
        if (ctx.streak('falls').add() >= FALL_LIMIT)
            return { fail: `${FALL_LIMIT} falls or displacements in a row (last: ${r.message})` };
        return;
    }
    // "Being used": another player is on the obstacle, one at a time. The pause gives him time to leave.
    const failed = OBSTACLE_BUSY.test(r.message) ? lostOne(ctx, r.message) : OBSTACLE_FAILS.miss(ctx, r.message);
    if (failed) return failed;
    if (r.reason === 'refused') yield* ticks(RETRY_TICKS);
}

export default defineTask({
    name: 'agility',
    description:
        'Runs laps of an agility course for Agility XP. Each obstacle is picked from where the bot stands, so it ' +
        'resumes mid-lap and re-routes after a fall. It does not travel. Done after `laps` laps, at `toLevel`, or at a ' +
        "lap's edge once short of food (failed instead when `laps` is not reached). On the Wilderness course the laps " +
        'stay inside the compound and a done run first crosses the ridge out, to the door ' +
        `(${WILDERNESS.start.x},~${WILDERNESS.start.z}), or ends in the wolf field south of the ridge after a fall on ` +
        'the way; a run stopped by anything else is left inside. With no food left there it carries on to the end of the ' +
        'lap whatever its HP. The Wilderness guard is off for that course, and a done run leaves the bot in the ' +
        'Wilderness: travel out next. Attacked by a player it leaves by the gate, praying and eating on the way, and fails ' +
        '`attacked`: carry nothing but food.',
    rules: [
        `The bot's base Agility level must reach the course's: ${Object.entries(COURSES)
            .map(([c, k]) => `${c} ${k.agilityLevel}`)
            .join(', ')}.`,
        `The bot must start at the course: on it, within these many tiles of its start (${Object.entries(COURSES)
            .map(([c, k]) => `${c} ${k.reach}`)
            .join(', ')}). Run \`travel\` there first.`,
    ],
    spots: [
        `"gnome": Tree Gnome Stronghold, no failure, about 86.5 XP per lap before the server's 25x; course start ` +
            `{x:${GNOME.start.x},z:${GNOME.start.z}}, the \`travel\` target (Lumbridge is about 700 tiles away, wolves on the way).`,
        '"barbarian": Barbarian Outpost; start north of the pipe at (2552,3562) (travel to {x:2552,z:3562}) or anywhere in the yard. ' +
            'Rope swing, log, net, ledge, ladder, three walls, 139.5 XP a lap before 25x; the rope, log and ledge can fail, 9-17% HP each; ' +
            'falls into the pit under the rope are climbed out of and retried; carry food, `minFood`.',
        `"wilderness": Wilderness course at (${WILDERNESS.start.x},${WILDERNESS.start.z}), Wilderness level ~53: PvP risk, white wolves in the field ` +
            'south of the door, skeletons in the pit cave. Ridge in, then laps of pipe, rope, stepping stones, log, rocks, 571 XP a ' +
            'lap before 25x, and the ridge out; every obstacle but the pipe can fail for 15-22% HP. The walk refuses the Wilderness, so stand at its edge first, then ' +
            `travel to {x:${WILDERNESS.start.x},z:${WILDERNESS.start.z}} with wilderness:true. Carry only food and no valuables (a PvP or skeleton death loses the whole inventory).`,
    ],
    params: Params,
    outcomes: ATTACKED_OUTCOME,
    memory: (): AgilityMemory => ({ laps: 0 }),
    allowWilderness: params => params.course === 'wilderness',
    // No under-attack guard: an obstacle is a script that carries the bot off (the skeletons beside the Wilderness
    // course and its wolves fall behind), and being hit does not cancel it. The low-HP guard eats; with no food left
    // it fails the run in a fight on the other courses, and is held off on the Wilderness one (keepGoingWithoutFood).
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,
    // A hit does not stop an obstacle, so a run starts under attack: the skeletons beside the Wilderness course may not let up between runs.
    startInCombat: () => true,
    // The compound has no way out but the lap: with no food left, resting in place or failing there only feeds the
    // attackers, and a fall takes a share of current HP.
    keepGoingWithoutFood: params => params.course === 'wilderness',

    preflight(ctx) {
        const course = courseOf(ctx);
        const s = ctx.state();
        const low = refuseSkillLevel(s, 'Agility', course.agilityLevel, `the ${ctx.params.course} course`);
        if (low) return low;
        const p = spotOf(s);
        if (!p) return 'no player in state';
        if (!nextObstacle(course, s) && !onCourseGround(course, p))
            return `not at the ${ctx.params.course} course: at (${p.x},${p.z}) level ${p.level}; this task does not travel there`;
        const food = foodCount(s);
        // Inside a compound a run short of food still has to lap to its edge and leave.
        if (food < minFood(ctx.params) && !course.closed?.holds(p))
            return `the ${ctx.params.course} course needs ${minFood(ctx.params)} food (minFood), bot has ${food}`;
        return null;
    },

    // The compound's gate is the only way out of it, and the pit's ladder leads back in: the `attacked` step takes them.
    // Outside, the shared guard gets the bot away.
    whenAttacked: (params, s) => {
        const p = spotOf(s);
        return p && COURSES[params.course].closed?.holds(p) ? 'own-way' : 'ends';
    },

    steps: [
        stopStep(
            'attacked',
            ctx => ctx.params.course === 'wilderness' && playerAttack(ctx).on(ctx.state()),
            ctx => ({ fail: `a player attacked; out of the compound after ${ctx.memory.laps} laps`, code: 'attacked' }),
        ),
        stopStep(
            'leave',
            ctx => ctx.params.leave,
            ctx => ({ done: `out of the compound${leaveNote(ctx)}` }),
        ),
        stopStep(
            'stop-laps',
            ctx => ctx.params.laps !== undefined && ctx.memory.laps >= ctx.params.laps,
            ctx => ({ done: `${ctx.memory.laps} laps${leaveNote(ctx)}` }),
        ),
        stopStep(
            'stop-level',
            ctx =>
                ctx.params.toLevel !== undefined &&
                (findSkill(ctx.state(), 'Agility')?.baseLevel ?? 0) >= ctx.params.toLevel &&
                atLapStart(ctx),
            ctx => ({ done: `Agility ${ctx.params.toLevel} after ${ctx.memory.laps} laps${leaveNote(ctx)}` }),
        ),
        // Between obstacles, where an eat works (mid-script it does not): keep HP out of the low-HP guard's reach.
        eatStep<AgilityParams>({
            wants: s => hpBelow(s, EAT_BELOW_FRACTION) && !!findFood(s),
            food: findFood,
            streak: EAT_FAILS,
            failText: (_, r) => `${EAT_FAIL_LIMIT} eats in a row failed (last: ${r.message})`,
            logFailure: (food, r) => `eat ${food.name} failed (${r.reason}): ${r.message}`,
        }),
        stopStep('out-of-food', outOfFood, ctx => {
            const reason = `out of food after ${ctx.memory.laps} laps${leaveNote(ctx)}`;
            // Short of the laps asked for: the caller asked for more than the food allowed.
            if (ctx.params.laps !== undefined && ctx.memory.laps < ctx.params.laps) return { fail: reason };
            return { done: reason };
        }),
        {
            // Standing on the course's ground but on none of the obstacles' sides: walk to the lap start.
            name: 'to-course-start',
            when: ctx => !!ctx.state().player && !nextOf(ctx),
            *run(ctx) {
                const course = courseOf(ctx);
                const p = spotOf(ctx.state());
                if (!p || !onCourseGround(course, p))
                    return { fail: `off the ${ctx.params.course} course at (${p?.x},${p?.z}) level ${p?.level}` };
                const failure = yield* walkToArea(ctx, course.start);
                if (failure) return { fail: failure };
            },
        },
        {
            name: 'obstacle',
            when: () => true,
            *run(ctx) {
                const o = nextOf(ctx);
                // to-course-start takes every state with no obstacle, so this is a broken invariant.
                if (!o) return { fail: 'no obstacle for where the bot stands' };
                return yield* crossNext(ctx, o);
            },
        },
    ],
});
