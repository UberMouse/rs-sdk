// "Stay near here": the area param, the walk back to it, and which targets count as inside it.
// Every task that works one spot (trees, rocks, fishing spots, monsters) shares this.
import { z } from 'zod/v4';
import { timedOutAdvancing, WALK_MAX_TICKS, walkTo } from '../actions/walk';
import { log, type Op } from '../core/op';
import type { Step, TaskContext } from './task';
import { distance } from './util';
import { assertWindowCovers, failStreakTicks } from './watchdog';
import { squareReachesWilderness } from './wilderness';

/** Radius floor: the walk tolerance is radius - 1, so a smaller area could never be reached. */
const MIN_AREA_RADIUS = 2;
const DEFAULT_AREA_RADIUS = 15;
/**
 * The bot stands up to this many tiles from what it works on, so a target at the area's edge must
 * not pull it far enough out to trigger the walk back.
 */
const WORK_REACH = 2;
const MAX_WALK_TOLERANCE = 3;
/** Consecutive failed walks to the area before the task fails. */
export const WALK_FAIL_LIMIT = 3;
/** What walkToArea's failed walks can hold a task silent for: a task with `silent` that walks to its area lists it. */
export const WALK_TO_AREA_SILENT_TICKS = failStreakTicks(WALK_FAIL_LIMIT, WALK_MAX_TICKS);

export const AreaSchema = z
    .object({
        x: z.number().describe('Tile x of the area centre.'),
        z: z.number().describe('Tile z of the area centre.'),
        radius: z
            .number()
            .min(MIN_AREA_RADIUS)
            .default(DEFAULT_AREA_RADIUS)
            .describe('Tiles (straight-line) from the centre that count as inside.'),
        level: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe(
                "The floor the area is on. Omit to walk on the floor the bot is on at the run's first walk there (0 across the surface/underground divide, or from an upper floor with no way there when the ground has one); set it (0 for the surface) when the bot may start on another, e.g. a bank walk from the first floor of a house.",
            ),
    })
    .describe(
        'Stay near here: the bot walks to the area when away from it, and only targets within `radius` of the centre count as inside it.',
    );
export type Area = z.infer<typeof AreaSchema>;

/** A target the task may work on: within the radius when there is an area, anywhere when there isn't. */
export function inArea(area: Area | undefined, point: { x: number; z: number }): boolean {
    return !area || distance(area, point) <= area.radius;
}

/** Preflight check for an area param; returns a refusal reason or null. */
export function refuseArea(area: Area | undefined): string | null {
    if (area && squareReachesWilderness(area.x, area.z, area.radius))
        return `area (${area.x},${area.z}) radius ${area.radius} reaches the Wilderness`;
    return null;
}

/**
 * Walks to the area centre, counting consecutive failures; returns a fail reason once past the limit.
 * Every caller in a run shares one `area.walkFails` counter, so the limit is per run, not per caller. A
 * walk that ran out of its ticks nearer the area than it started (a far area) is neither a failure nor
 * an arrival: it leaves the count alone, and the next walk carries on from there. `onFail` is called on
 * each failure it counts. A task with `silent` lists WALK_TO_AREA_SILENT_TICKS in it, or this throws.
 */
export function* walkToArea(
    ctx: TaskContext<unknown, object>,
    area: Area,
    onFail?: () => void,
    options: { spells?: boolean } = {},
): Op<string | null> {
    assertWindowCovers(ctx, 'the area walk (WALK_TO_AREA_SILENT_TICKS)', WALK_TO_AREA_SILENT_TICKS);
    const before = ctx.distanceTo(area.x, area.z);
    const r = yield* walkTo(ctx, area.x, area.z, Math.min(MAX_WALK_TOLERANCE, area.radius - 1), {
        level: area.level,
        ...(options.spells ? { spells: true } : {}),
    });
    const fails = ctx.counter('area.walkFails');
    if (r.ok) {
        fails.reset();
        return null;
    }
    if (timedOutAdvancing(r, before, ctx.distanceTo(area.x, area.z))) {
        yield* log(`walk to area (${area.x},${area.z}) not there yet: ${r.message}`);
        return null;
    }
    yield* log(`walk to area (${area.x},${area.z}) failed: ${r.message}`);
    onFail?.();
    return fails.add() >= WALK_FAIL_LIMIT ? `can't walk to area (${r.message})` : null;
}

/** A step that walks the bot back once it has strayed beyond the area plus its work reach. */
export function returnToAreaStep<P>(areaOf: (params: P) => Area | undefined): Step<P, object> {
    return {
        name: 'return-to-area',
        // No player (logging in, respawning) is not "far away": distanceTo would be Infinity.
        when: ctx => {
            const a = areaOf(ctx.params);
            const player = ctx.state().player;
            return (
                !!a &&
                !!player &&
                (ctx.distanceTo(a.x, a.z) > a.radius + WORK_REACH ||
                    (a.level !== undefined && player.level !== a.level))
            );
        },
        *run(ctx) {
            const a = areaOf(ctx.params);
            // Narrowing only: when() guarantees it.
            if (!a) return;
            const failure = yield* walkToArea(ctx, a);
            if (failure) return { fail: failure };
        },
    };
}
