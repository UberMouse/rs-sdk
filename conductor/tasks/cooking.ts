import { z } from 'zod/v4';
import type { NearbyLoc } from '../../sdk/types';
import { COOK_WAIT_TICKS, cook } from '../actions/cook';
import { drop } from '../actions/drop';
import { collisionPaths } from '../actions/paths';
import { WALK_MAX_TICKS, timedOutAdvancing, walkTo } from '../actions/walk';
import { type Op, log, scan, ticks } from '../core/op';
import { AreaSchema, inArea, refuseArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS } from '../lib/area';
import { refuseSkillLevel } from '../lib/preflight';
import { failStreak } from '../lib/streak';
import { defineTask, stepBudgetTicks, type TaskContext } from '../lib/task';
import { chebyshev, countItems, exactName } from '../lib/util';
import { isInWilderness } from '../lib/wilderness';

/**
 * Raw foods this task cooks, by lowercase item name: the Cooking level from
 * server/content/scripts/skill_cooking/configs/cooking_source/cooking_generic.dbrow (levelrequired).
 * `cooked meat` is cooked again on purpose, for Burnt meat (Witch's Potion).
 * Left out: foods with a special cooking row (karambwan, lava eel, ugthanki meat) and fish the game content lacks
 * (monkfish). A name missing here is refused in preflight.
 */
const FOOD_LEVELS: Record<string, number | undefined> = {
    'raw shrimps': 1,
    'raw anchovies': 1,
    'raw sardine': 1,
    'raw herring': 5,
    'raw trout': 15,
    'raw pike': 20,
    'raw salmon': 25,
    'raw tuna': 30,
    'raw lobster': 40,
    'raw swordfish': 45,
    'raw cod': 18,
    'raw mackerel': 10,
    'raw bass': 43,
    'raw shark': 80,
    'raw sea turtle': 82,
    'raw manta ray': 91,
    'raw beef': 1,
    'raw chicken': 1,
    'raw rat meat': 1,
    'raw bear meat': 1,
    // Cooking cooked meat again always burns it (cooking_burn_meat, successchance 1/1): the way to burnt meat (Witch's
    // Potion) at a Cooking level that no longer burns.
    'cooked meat': 1,
};

/**
 * Loc names of usable cooking sources: Range (cooking_oven), Fire, Fireplace and Cooking pot
 * (cooking_fire). The castle kitchen's "Cooking range" is quest-gated (Cook's Assistant) and does not match.
 */
const SOURCE = /^(range|fire|fireplace|cooking pot)$/i;
/** What cooking the foods above leaves behind when it burns. */
const BURNT = /^burnt (fish|meat|chicken|lobster|swordfish|shark|sea turtle|manta ray)$/i;
/** Within this many tiles of the source the client's own pathing reaches it; further, the task walks first. */
const SOURCE_REACH = 2;
const COOK_FAIL_LIMIT = 4;
const STEP_TIMEOUT_MS = 120_000;
/** The longest walk to a source: walkTo caps itself to the step's budget less the cook that follows it. */
const SOURCE_WALK_TICKS = Math.min(WALK_MAX_TICKS, stepBudgetTicks(STEP_TIMEOUT_MS) - COOK_WAIT_TICKS);
/** A cook streak's worstTicks: the longest attempt the watchdog sees nothing change in, a walk that never moves the bot, then a cook that does nothing. */
const ATTEMPT_SILENT_TICKS = SOURCE_WALK_TICKS + COOK_WAIT_TICKS;
const COOK_FAILS = failStreak({
    name: 'cookFails',
    limit: COOK_FAIL_LIMIT,
    worstTicks: ATTEMPT_SILENT_TICKS,
    what: 'cooks',
});
/** The watchdog outlasts the fail streaks, so the task's own reason surfaces and not `stuck`. */
const SILENT = [COOK_FAILS, WALK_TO_AREA_SILENT_TICKS];
/** Standing places around a source, nearest ring first: its 8 neighbours, then the ring beyond (a wider source). */
const APPROACH_RINGS = [1, 2];
const tileKey = (tx: number, tz: number) => `${tx},${tz}`;
const unreachableLast = (l: NearbyLoc) => (l.reachable === false ? 1 : 0);
const sameLoc = (a: NearbyLoc, b: NearbyLoc) => a.name === b.name && a.x === b.x && a.z === b.z && a.level === b.level;

const Params = z.object({
    food: z
        .string()
        .describe(
            'The food to cook, by its exact item name (whole name, case-insensitive, e.g. "Raw shrimps", or "Cooked meat" to burn it deliberately); only this food is cooked.',
        ),
    area: AreaSchema.optional().describe(
        'Cook at a source within `radius` of this centre, walking there when further. Omit to use one in sight of the bot; a source in sight further off is walked to.',
    ),
    dropBurnt: z
        .boolean()
        .default(false)
        .describe(
            'Drop the burnt food (fish, meat, chicken, lobster, swordfish, shark, sea turtle, manta ray) once nothing is left to cook.',
        ),
});

type CookingParams = z.infer<typeof Params>;

interface CookingMemory {
    /** Tiles around the unreachable `source` tried so far, as "x,z". */
    approached: string[];
    /** The source `approached` belongs to, as "x,z,level"; a different source starts the tiles afresh. */
    source: string | null;
}
type Ctx = TaskContext<CookingParams, CookingMemory>;

const rawHeld = (ctx: Ctx) => countItems(ctx.state(), exactName(ctx.params.food));
const burntHeld = (ctx: Ctx) => countItems(ctx.state(), BURNT);

/**
 * The cooking source to use among `locs` (inside the area, if any): the nearest one the bot can reach from
 * where it stands, else the nearest in view. `reachable` is judged from the bot's own tile, and a Range
 * can be open on one side only, so one reading `false` is walked round (`approach`), not given up on.
 */
function usable(ctx: Ctx, locs: readonly NearbyLoc[]): NearbyLoc | null {
    const away = (l: NearbyLoc) => ctx.distanceTo(l.x, l.z);
    const candidates = locs.filter(
        l => SOURCE.test(l.name) && !isInWilderness(l.level, l.x, l.z) && inArea(ctx.params.area, l),
    );
    return candidates.sort((a, b) => unreachableLast(a) - unreachableLast(b) || away(a) - away(b))[0] ?? null;
}

/**
 * The tiles to try standing on to reach `source`: walkable, inside the area, not tried yet, the nearer ring
 * first and the nearer to the bot within it.
 */
function approachTiles(ctx: Ctx, source: NearbyLoc): { x: number; z: number }[] {
    const paths = ctx.pathfinder ?? collisionPaths;
    const tried = new Set(ctx.memory.approached);
    const found: { x: number; z: number; ring: number }[] = [];
    for (const ring of APPROACH_RINGS)
        for (let dx = -ring; dx <= ring; dx++)
            for (let dz = -ring; dz <= ring; dz++) {
                const tx = source.x + dx;
                const tz = source.z + dz;
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring || tried.has(tileKey(tx, tz))) continue;
                if (!paths.walkable(source.level, tx, tz) || isInWilderness(source.level, tx, tz)) continue;
                if (inArea(ctx.params.area, { x: tx, z: tz })) found.push({ x: tx, z: tz, ring });
            }
    return found.sort((a, b) => a.ring - b.ring || ctx.distanceTo(a.x, a.z) - ctx.distanceTo(b.x, b.z));
}

/**
 * Walks to the next untried tile around `source`, which reads unreachable from where the bot stands: the
 * caller looks again afterwards and cooks if the source now reaches. A `{ fail }` once no tile is left.
 */
function* approach(ctx: Ctx, source: NearbyLoc): Op<{ fail: string } | null> {
    const p = ctx.state().player;
    if (p) {
        // Where the bot stands has been judged: unreachable from here.
        const here = tileKey(p.worldX, p.worldZ);
        if (!ctx.memory.approached.includes(here)) ctx.memory.approached.push(here);
    }
    const next = approachTiles(ctx, source)[0];
    if (!next) {
        const ringTried = ctx.memory.approached.filter(k => {
            const [tx = 0, tz = 0] = k.split(',').map(Number);
            return chebyshev({ x: tx, z: tz }, source) <= Math.max(...APPROACH_RINGS);
        }).length;
        return {
            fail: `${source.name} at (${source.x},${source.z}) is in sight but cannot be reached from the tiles around it${ctx.params.area ? ' inside the area' : ''} (tried ${ringTried})`,
        };
    }
    yield* log(`${source.name} at (${source.x},${source.z}) is not reachable from here: trying (${next.x},${next.z})`);
    const before = ctx.distanceTo(next.x, next.z);
    const w = yield* walkTo(ctx, next.x, next.z, 0, { reserveTicks: COOK_WAIT_TICKS });
    // A walk still closing in on a far tile is carried on, so the tile is not spent yet.
    if (!w.ok && timedOutAdvancing(w, before, ctx.distanceTo(next.x, next.z))) return null;
    ctx.memory.approached.push(tileKey(next.x, next.z));
    if (!w.ok) yield* log(`walk to (${next.x},${next.z}) failed: ${w.message}`);
    // The next state judges reach from the new tile.
    yield* ticks(1);
    return null;
}

// Counter.add(0) reads the total without changing it.
const tally = (ctx: Ctx) => `${ctx.counter('cooked').add(0)} cooked, ${ctx.counter('burnt').add(0)} burnt`;

/**
 * Walks to `source` if needed and cooks one item: null when it cooked, `'again'` when the walk ended where the
 * source does not reach (the next loop approaches it), `{ fail }` when no retry can help, else `{ failure }` to count.
 */
function* cookOnce(ctx: Ctx, source: NearbyLoc): Op<{ fail: string } | { failure: string } | 'again' | null> {
    if (ctx.distanceTo(source.x, source.z) > SOURCE_REACH) {
        const w = yield* walkTo(ctx, source.x, source.z, SOURCE_REACH, { reserveTicks: COOK_WAIT_TICKS });
        if (!w.ok) return { failure: `Cannot reach ${source.name}: ${w.message}` };
        const now = ctx.state().nearbyLocs.find(l => sameLoc(l, source));
        if (now?.reachable === false) return 'again';
    }
    const r = yield* cook(ctx, exactName(ctx.params.food), source);
    if (r.ok) {
        ctx.counter(r.burnt ? 'burnt' : 'cooked').add();
        ctx.memory.approached = [];
        return null;
    }
    // Not cooked, whatever the game said, and retrying cannot change these.
    if (r.reason === 'level-too-low' || r.reason === 'members' || r.reason === 'cant-cook') return { fail: r.message };
    if (r.reason === 'not-allowed')
        return { fail: `${source.name} at (${source.x},${source.z}) is not usable: ${r.message}` };
    return { failure: r.message };
}

export default defineTask({
    name: 'cooking',
    description:
        'Cooks one raw food type on a Range, Fire, Fireplace or Cooking pot until none of it is left, then done. ' +
        'This game version has no cook-all menu: one item is cooked per use, about 3-4 ticks. ' +
        'Burnt food is normal at low levels and never a failure; the run reports "N cooked, M burnt". ' +
        "Cooked meat can be cooked again on purpose; it always burns, giving Burnt meat (Witch's Potion). " +
        'Cooking stops only when none of the food is left, so every Cooked meat held is burnt. ' +
        'Fails when no source is in sight (pass `area`), or when none can be reached from any tile beside it: ' +
        'a source the bot cannot reach from where it stands is walked round (each tile beside it inside the area is tried). ' +
        'The quest-gated "Cooking range" in the Lumbridge castle kitchen is never used.',
    rules: [
        `\`food\` must be one of these, with the base Cooking level each needs: ${Object.entries(FOOD_LEVELS)
            .map(([food, level]) => `${food} ${level}`)
            .join(', ')}. Any other food is refused.`,
        'Refuses to start with none of the food in the inventory or below its Cooking level.',
    ],
    spots: [
        "The Range at (3230,3196), south of Bob's Brilliant Axes in Lumbridge: `area` {x:3230,z:3196,radius:6}. It is reachable only from its east side (x 3231), so a bot arriving from the west walks round to it.",
        'The Cooking pot at (3232,3238) beside the Lumbridge general store: `area` {x:3232,z:3238,radius:6}.',
    ],
    params: Params,
    memory: (): CookingMemory => ({ approached: [], source: null }),
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,

    preflight(ctx) {
        const s = ctx.state();
        if (rawHeld(ctx) === 0) return `no "${ctx.params.food}" in inventory`;
        const need = FOOD_LEVELS[ctx.params.food.toLowerCase()];
        if (need === undefined)
            return `unknown food "${ctx.params.food}" (known: ${Object.keys(FOOD_LEVELS).join(', ')})`;
        return refuseSkillLevel(s, 'Cooking', need, ctx.params.food) ?? refuseArea(ctx.params.area);
    },

    steps: [
        {
            name: 'drop-burnt',
            when: ctx => ctx.params.dropBurnt && rawHeld(ctx) === 0 && burntHeld(ctx) > 0,
            *run(ctx) {
                const dropped = yield* drop(ctx, BURNT);
                if (!dropped.ok) return { fail: `could not drop the burnt food: ${dropped.message}` };
            },
        },
        {
            name: 'finish',
            when: ctx => rawHeld(ctx) === 0,
            run: ctx => ({ done: `no ${ctx.params.food} left: ${tally(ctx)}` }),
        },
        returnToAreaStep<CookingParams>(params => params.area),
        {
            name: 'cook',
            when: () => true,
            *run(ctx) {
                let source = usable(ctx, ctx.state().nearbyLocs);
                // Beyond what the state lists: the extended scan sees further.
                if (!source) source = usable(ctx, yield* scan());
                if (!source)
                    return {
                        fail: ctx.params.area
                            ? `no Range, Fire, Fireplace or Cooking pot within ${ctx.params.area.radius} tiles of (${ctx.params.area.x},${ctx.params.area.z})`
                            : 'no Range, Fire, Fireplace or Cooking pot in sight (pass `area`)',
                    };
                const key = `${source.x},${source.z},${source.level}`;
                if (ctx.memory.source !== key) {
                    ctx.memory.source = key;
                    ctx.memory.approached = [];
                }
                if (source.reachable === false) {
                    const a = yield* approach(ctx, source);
                    return a ?? undefined;
                }
                const r = yield* cookOnce(ctx, source);
                if (r === 'again') return;
                if (r === null) {
                    COOK_FAILS.clear(ctx);
                    return;
                }
                if ('fail' in r) return r;
                yield* log(`cook failed: ${r.failure}`);
                return COOK_FAILS.miss(ctx, r.failure);
            },
        },
    ],
});
