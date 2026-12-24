// Not ported: sdk/actions.ts has no agility method (closest: interactLoc @ 4c2069cc0).
// Crossing an agility course (courses.ts) obstacle by obstacle, for the agility task and for walkTo: the ground
// pathfinder has no route off a raised section, so walkTo finishes the course obstacles forward to the ground.
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import { log, type Op, scan } from '../core/op';
import { UNDERGROUND_Z } from '../lib/connectors';
import { distance } from '../lib/util';
import { climb, type ClimbResult } from './climb';
import type { ActionContext, Failure } from './context';
import { obstacle, OBSTACLE_SETTLE_TICKS, OBSTACLE_WAIT_TICKS, type ObstacleResult } from './obstacle';
import { type Course, COURSES, type Obstacle, type Spot } from './courses';

export function spotOf(s: BotWorldState): Spot | null {
    return s.player ? { x: s.player.worldX, z: s.player.worldZ, level: s.player.level } : null;
}

/** The tile with an underground z (pits and caves are drawn 6400 south of the surface) on the surface, for distances. */
const surfaceOf = (p: Spot) => ({ x: p.x, z: p.z >= UNDERGROUND_Z ? p.z - UNDERGROUND_Z : p.z });

/** On the course's plane and within its reach of the start. */
export function onCourseGround(course: Course, p: Spot): boolean {
    return p.level === 0 && distance(p, course.start) <= course.reach;
}

/**
 * The next obstacle for where the bot stands, or undefined when it is away from the course or on none of its sides.
 * `retry` is the label of an obstacle that just fell: when the bot is anywhere that obstacle can be tried again from
 * (`retryFrom`), that obstacle is next, ahead of what the position alone says.
 */
export function nextObstacle(course: Course, s: BotWorldState, retry?: string): Obstacle | undefined {
    const p = spotOf(s);
    if (!p || distance(surfaceOf(p), course.start) > course.reach) return undefined;
    const again = retry ? course.obstacles.find(o => o.label === retry) : undefined;
    if (again?.retryFrom?.(p)) return again;
    return course.obstacles.find(o => o.from(p));
}

/** The obstacle's loc among `locs`: nearest to the bot of those within its `near` radius. */
function findObstacleLoc(o: Obstacle, locs: readonly NearbyLoc[], level: number): NearbyLoc | undefined {
    return locs
        .filter(
            l =>
                l.level === level &&
                (o.locId === undefined || l.id === o.locId) &&
                o.name.test(l.name) &&
                l.optionsWithIndex.some(opt => o.option.test(opt.text)) &&
                l.reachable !== false &&
                distance(l, o.near) <= o.near.radius,
        )
        .sort((a, b) => a.distance - b.distance)[0];
}

/** The obstacle's loc from the map data, as the SDK would list it. */
function knownLoc(o: Obstacle, s: BotWorldState): NearbyLoc | undefined {
    if (!o.known || !s.player) return undefined;
    const { id, x: kx, z: kz, opIndex, name, text } = o.known;
    return {
        id,
        name,
        x: kx,
        z: kz,
        level: s.player.level,
        distance: distance({ x: s.player.worldX, z: s.player.worldZ }, { x: kx, z: kz }),
        optionsWithIndex: [{ text, opIndex }],
        options: [text],
    };
}

/** The crossing, or an obstacle whose loc the scene does not show. */
export type CrossResult = ObstacleResult | Failure<'not-found'>;

/** A ladder's result as an obstacle's: it pays no XP. */
function ladderResult(r: ClimbResult): CrossResult {
    if (r.ok) return { ok: true, xp: 0 };
    if (r.reason === 'no-loc') return { ok: false, reason: 'not-found', message: r.message };
    if (r.reason === 'cant-reach') return { ok: false, reason: 'refused', message: r.message };
    if (r.reason === 'send-failed') return { ok: false, reason: 'send-failed', message: r.message };
    return { ok: false, reason: 'timeout', message: r.message };
}

/** Crosses obstacle `o` from where the bot stands: finds its loc (scene, scan, then the map data), then `obstacle`. */
export function* crossObstacle(ctx: ActionContext, o: Obstacle): Op<CrossResult> {
    if (o.ladder) return ladderResult(yield* climb(ctx, o.ladder));
    const state = ctx.state();
    const level = state.player?.level ?? 0;
    let loc = findObstacleLoc(o, state.nearbyLocs, level);
    if (!loc) loc = findObstacleLoc(o, yield* scan(), level);
    if (!loc) loc = knownLoc(o, state);
    if (!loc) return { ok: false, reason: 'not-found', message: `no ${o.label} found near (${o.near.x},${o.near.z})` };
    return yield* obstacle(ctx, loc, o.option, o.settle);
}

/** The course whose raised section the bot stands on. */
export function courseSectionOf(s: BotWorldState): { name: string; course: Course } | undefined {
    const p = spotOf(s);
    if (!p || p.level === 0) return undefined;
    for (const [name, course] of Object.entries(COURSES)) {
        const b = course.section;
        if (p.x >= b.minX && p.x <= b.maxX && p.z >= b.minZ && p.z <= b.maxZ) return { name, course };
    }
    return undefined;
}

/**
 * Obstacle attempts (crossed or not) a walk makes to get off a course section before giving up. From plane 1
 * the gnome course crosses three (branch up, tightrope, branch down); 5 is those three plus 2 retries.
 */
const LEAVE_COURSE_ATTEMPTS = 5;

/** The worst case of one obstacle attempt, in ticks (its send, wait and settle). */
export const LEAVE_ATTEMPT_TICKS = OBSTACLE_WAIT_TICKS + OBSTACLE_SETTLE_TICKS + 1;

type LeaveCourseResult = { ok: true; crossed: number } | Failure<'no-time' | 'failed'>;

/**
 * When the bot stands on a course's raised section, crosses its obstacles forward until it is back on the
 * ground, where the pathfinder routes from. Nothing to do (`crossed: 0`) anywhere else. `reserveTicks` are the
 * ticks the caller still needs afterwards: an obstacle is not started without its worst case left.
 */
export function* leaveCourse(ctx: ActionContext, reserveTicks = 0): Op<LeaveCourseResult> {
    let crossed = 0;
    for (let attempt = 0; attempt < LEAVE_COURSE_ATTEMPTS; attempt++) {
        const s = ctx.state();
        const section = courseSectionOf(s);
        if (!section) return { ok: true, crossed };
        const p = spotOf(s);
        const at = `(${p?.x},${p?.z}) level ${p?.level}`;
        const left = ctx.stepTicksLeft();
        if (left !== undefined && left < LEAVE_ATTEMPT_TICKS + reserveTicks)
            return {
                ok: false,
                reason: 'no-time',
                message: `on the ${section.name} course at ${at} with ${left} ticks left to cross an obstacle`,
            };
        const o = nextObstacle(section.course, s);
        if (!o) return { ok: false, reason: 'failed', message: `no obstacle leads on from ${at}` };
        if (attempt === 0)
            yield* log(`walk: on the ${section.name} course at ${at}; crossing obstacles to the ground first`);
        const r = yield* crossObstacle(ctx, o);
        if (r.ok) crossed++;
        else yield* log(`walk: ${o.label} failed (${r.reason}): ${r.message}`);
    }
    const section = courseSectionOf(ctx.state());
    if (!section) return { ok: true, crossed };
    return {
        ok: false,
        reason: 'failed',
        message: `still on the ${section.name} course section after ${LEAVE_COURSE_ATTEMPTS} obstacles`,
    };
}
