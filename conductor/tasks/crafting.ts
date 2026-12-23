import { z } from 'zod/v4';
import { shortestNameMatch } from '../../sdk/action-quantity';
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import {
    CLAY,
    FIRE_WAIT_TICKS,
    fire,
    POTTERY,
    POTTERY_PRODUCTS,
    type PotteryProduct,
    SHAPE_CLOSE_TICKS,
    SHAPE_MAKE_TICKS,
    SHAPE_MENU_TICKS,
    shape,
    SOFT_CLAY,
    soften,
    SOFTEN_WAIT_TICKS,
    unfiredOf,
    WATER_SOURCE,
} from '../actions/pottery';
import type { Failure } from '../actions/context';
import { HeldQueue, type HeldRecipe, workQueue } from '../actions/held-queue';
import { pickup } from '../actions/pickup';
import { useEachOnLoc } from '../actions/use';
import { WALK_MAX_TICKS, walkTo } from '../actions/walk';
import { log, type Op, type Outcome, wait } from '../core/op';
import { AreaSchema, refuseArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS } from '../lib/area';
import { mayTake } from '../lib/ground-owner';
import { UNDER_ATTACK_NOTE, underAttackGuard } from '../lib/interrupts';
import { refuseSkillLevel } from '../lib/preflight';
import { failStreak, type PhraseStreak } from '../lib/streak';
import { waitForRespawn } from '../lib/respawn';
import { type AreaWatch, newAreaWatch } from '../lib/area-watch';
import { defineTask, type Step, stepBudgetTicks, type TaskContext } from '../lib/task';
import { countItemId, countItems, findSkill, INVENTORY_SLOTS } from '../lib/util';

const WHEEL = /potter'?s wheel/i;
const OVEN = /pottery oven/i;
export const FAIL_LIMIT = 4;
/** Within this many tiles of the wheel or oven the client's own pathing reaches it; further, the task walks first. */
const STATION_REACH = 2;
const STEP_TIMEOUT_MS = 90_000;
/** Ticks a missing station is waited for before the miss counts as a failure (the loc list can lose it for a tick). */
export const STATION_WAIT_TICKS = 3;
const CLOSE_MAX_TICKS = SHAPE_CLOSE_TICKS + 1;
/** The longest shape op: a stale menu closed, the menu wait, the make wait, and the close on a bailout (a bailout never waits for the make, so this over-counts). */
const SHAPE_MAX_TICKS = 2 * CLOSE_MAX_TICKS + SHAPE_MENU_TICKS + SHAPE_MAKE_TICKS;
/** The longest op after a walk to a station: what the walk leaves of the step (its reserveTicks). */
export const OP_MAX_TICKS = Math.max(SHAPE_MAX_TICKS, FIRE_WAIT_TICKS, SOFTEN_WAIT_TICKS);
/** The longest walk to a station: walkTo caps itself to the step's budget less OP_MAX_TICKS. */
export const STATION_WALK_TICKS = Math.min(WALK_MAX_TICKS, stepBudgetTicks(STEP_TIMEOUT_MS) - OP_MAX_TICKS);
/** The longest attempt that changes nothing the watchdog sees: a walk that never moves the bot, then the op. */
export const ATTEMPT_SILENT_TICKS = STATION_WALK_TICKS + OP_MAX_TICKS;
const SHAPE_FAILS = failStreak({
    name: 'shapeFails',
    limit: FAIL_LIMIT,
    worstTicks: ATTEMPT_SILENT_TICKS,
    what: 'shapes',
});
const FIRE_FAILS = failStreak({
    name: 'fireFails',
    limit: FAIL_LIMIT,
    worstTicks: ATTEMPT_SILENT_TICKS,
    what: 'firings',
});
const SOFTEN_FAILS = failStreak({
    name: 'softenFails',
    limit: FAIL_LIMIT,
    worstTicks: ATTEMPT_SILENT_TICKS,
    what: 'softens',
});
const SILENT = [SHAPE_FAILS, FIRE_FAILS, SOFTEN_FAILS, WALK_TO_AREA_SILENT_TICKS];

const Params = z.object({
    method: z
        .enum(['pottery', 'glass'])
        .default('pottery')
        .describe(
            '"pottery" shapes and fires clay. "glass" is the Entrana loop for unpowered orbs: seaweed from the ground spawns cooked to soda ash, sand from the sand pit, molten glass at the furnace, blown with a glassblowing pipe on the walks and standing only when the pack lacks room (all of it standing with no `carry` on the run), the orbs dropped.',
        ),
    laps: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
            'With `method` "glass": stop after this many laps, their glass blown and orbs dropped. Omit to loop until stopped.',
        ),
    product: z
        .enum(POTTERY_PRODUCTS)
        .default('pot')
        .describe(
            `The pottery item to shape, with the base Crafting level it needs: ${POTTERY_PRODUCTS.map(p => `"${p}" ${POTTERY[p].level}`).join(', ')}.`,
        ),
    fire: z
        .boolean()
        .default(true)
        .describe(
            'Also fire the unfired product in a pottery oven (more XP, no level needed; the product sometimes cracks); false stops at the unfired item.',
        ),
    area: AreaSchema.optional().describe(
        'Centre it on the wheel and oven: the bot stays near them and walks back when further than `radius`. Omit to work where it stands.',
    ),
});

type CraftParams = z.infer<typeof Params>;
interface CraftMemory {
    /** The glass lap's step; null before the first, when the pack says it (stageOf). */
    stage: Stage | null;
    laps: number;
    noSpawnSince: number | null;
    /** The glass queue of a run whose phase carries none. */
    queue: HeldQueue | null;
    watch: AreaWatch;
}
type Ctx = TaskContext<CraftParams, CraftMemory>;

const craftingLevel = (s: BotWorldState) => findSkill(s, 'Crafting')?.baseLevel ?? 0;

/** Clay the inventory can still soften: as many as there are clays and water containers. */
const softenable = (s: BotWorldState) => Math.min(countItems(s, CLAY), countItems(s, WATER_SOURCE));
const softClay = (s: BotWorldState) => countItems(s, SOFT_CLAY);
/** Items to shape: the soft clay held and what the clay and water can still make. */
const toShape = (s: BotWorldState) => softClay(s) + softenable(s);
const toFire = (ctx: Ctx, product: PotteryProduct) =>
    ctx.params.fire ? countItems(ctx.state(), unfiredOf(product)) : 0;

/** The nearest reachable station matching `name`, or null. */
function findStation(state: BotWorldState, name: RegExp): NearbyLoc | null {
    const match = shortestNameMatch(state.nearbyLocs, name);
    return match && match.reachable !== false ? match : null;
}

/** Walks within STATION_REACH of a station further away, leaving the step room for the op after it; the failure message, or null. */
function* walkToStation(ctx: Ctx, station: NearbyLoc): Op<string | null> {
    if (ctx.distanceTo(station.x, station.z) <= STATION_REACH) return null;
    const w = yield* walkTo(ctx, station.x, station.z, STATION_REACH, { reserveTicks: OP_MAX_TICKS });
    return w.ok ? null : w.message;
}

interface StationWork<R extends string> {
    /** The verb the log line uses ("shape failed"). */
    verb: string;
    fails: PhraseStreak;
    station: RegExp;
    /** What the station is called in a failure ("potter's wheel"); the last word ("wheel") names it in short. */
    noun: string;
    op: (station: NearbyLoc) => Op<{ ok: true } | Failure<R>>;
    /** Reasons not worth retrying: the run fails with the op's message. */
    fatal: readonly NoInfer<R>[];
}

/** One attempt at a station step: find the station, walk up to it, run its op; FAIL_LIMIT failures in a row end the run. */
function* workAtStation<R extends string>(ctx: Ctx, w: StationWork<R>): Op<Outcome> {
    const short = w.noun.split(' ').at(-1) ?? w.noun;
    const seen = yield* wait('station in view', st => findStation(st, w.station) !== null, STATION_WAIT_TICKS);
    const station = findStation(seen.state, w.station);
    if (!station) {
        return w.fails.missWith(ctx, `no reachable ${w.noun} nearby (pass \`area\` at the ${short})`);
    }
    const walkFailed = yield* walkToStation(ctx, station);
    if (walkFailed) {
        yield* log(`walk to the ${short} failed: ${walkFailed}`);
        return w.fails.missWith(ctx, `can't reach the ${short} (${walkFailed})`);
    }
    const r = yield* w.op(station);
    if (r.ok) {
        w.fails.clear(ctx);
        return;
    }
    yield* log(`${w.verb} failed: ${r.message}`, { reason: r.reason });
    if (w.fatal.includes(r.reason)) return { fail: r.message };
    return w.fails.miss(ctx, r.message);
}

// The Entrana glass loop (`method: 'glass'`): seaweed spawns, range, sand pit, furnace, then the orbs blown on the walks.
const SEAWEED_ID = 401;
const SODA_ASH_ID = 1781;
const SAND_ID = 1783;
const BUCKET_ID = 1925;
const MOLTEN_GLASS_ID = 1775;
const ORB_ID = 567;
const PIPE_ID = 1785;
const FURNACE_ID = 2781;
/** Stafforb's level in skill_crafting/configs/glass. */
const ORB_LEVEL = 46;
/** A dark bear (level 19) wanders among the seaweed and killed a 10 Hitpoints character. */
export const GLASS_MIN_HITPOINTS = 30;

/** Uses on the pipe and the orbs' drop, for a phase's `carry`: glass is blown on the walks and the orbs dropped. */
export const blowing = (): HeldRecipe[] => [
    {
        label: 'blow orbs',
        use: PIPE_ID,
        on: MOLTEN_GLASS_ID,
        skill: 'Crafting',
        level: ORB_LEVEL,
        make: { option: 'orb' },
    },
    { label: 'drop orbs', use: ORB_ID, skill: 'Crafting', level: 1, drop: true },
];

interface Spawn {
    x: number;
    z: number;
    /** Where to stand for an item on a blocked tile. */
    stand?: { x: number; z: number };
}
/**
 * The seaweed spawns (maps m43_52) in the order they are taken, from the side the furnace walk arrives at to the range
 * side. Two more, (2803,3382) and (2804,3385), lie two tiles off any path.
 */
export const SEAWEED_TOUR: readonly Spawn[] = [
    { x: 2807, z: 3384 },
    { x: 2805, z: 3381 },
    { x: 2804, z: 3380 },
    { x: 2805, z: 3384, stand: { x: 2806, z: 3384 } },
    { x: 2807, z: 3386, stand: { x: 2807, z: 3385 } },
    { x: 2809, z: 3388, stand: { x: 2809, z: 3387 } },
    { x: 2810, z: 3387 },
    { x: 2809, z: 3385 },
];
const GLASS_SPOTS = {
    seaweed: { x: 2807, z: 3383 },
    range: { x: 2821, z: 3352 },
    sand: { x: 2817, z: 3343 },
    furnace: { x: 2832, z: 3351 },
};
/** The bot is at the seaweed (and takes spawns without a walk of its own) within this many tiles of the patch. */
const AT_SEAWEED = 10;
/** A lap goes on to the range with this many seaweed once no spawn is up; fewer, and it waits. */
const SHORT_LAP = 4;
/** How long with no seaweed up at all before failing: a ground spawn comes back in about 100 ticks, and others take it too. */
export const SEAWEED_GIVE_UP_TICKS = 1500;
/** One wait for a respawn, within the step's budget. */
const SEAWEED_WAIT_CHUNK_TICKS = 50;

const GLASS_FAILS = failStreak({
    name: 'glassFails',
    limit: FAIL_LIMIT,
    worstTicks: ATTEMPT_SILENT_TICKS,
    what: 'glass steps',
});

type Stage = 'pick' | 'cook' | 'fill' | 'smelt';

/** The tile is on Entrana (any floor): the island and the ship moored at it. */
export const inEntranaBounds = (worldX: number, worldZ: number) =>
    worldX >= 2795 && worldX <= 2880 && worldZ >= 3325 && worldZ <= 3405;
const onEntrana = (s: BotWorldState) => {
    const p = s.player;
    return !!p && p.level === 0 && inEntranaBounds(p.worldX, p.worldZ);
};
const glass = (ctx: Ctx) => ctx.params.method === 'glass';
const count = (ctx: Ctx, id: number) => countItemId(ctx.state(), id);
/** Seaweed to hold before cooking: one per bucket not already matched by soda ash. */
const seaweedWanted = (ctx: Ctx) =>
    Math.max(0, Math.min(SEAWEED_TOUR.length, count(ctx, BUCKET_ID) + count(ctx, SAND_ID) - count(ctx, SODA_ASH_ID)));
/** Where the pack says a lap stands, for a run that starts in the middle of one. */
function stageOf(ctx: Ctx): Stage {
    if (ctx.memory.stage) return ctx.memory.stage;
    const seaweed = count(ctx, SEAWEED_ID);
    const ash = count(ctx, SODA_ASH_ID);
    if (seaweed > 0) return seaweed >= seaweedWanted(ctx) ? 'cook' : 'pick';
    if (ash === 0) return 'pick';
    return count(ctx, SAND_ID) < ash && count(ctx, BUCKET_ID) > 0 ? 'fill' : 'smelt';
}
const inStage = (stage: Stage) => (ctx: Ctx) => glass(ctx) && stageOf(ctx) === stage;
const lapsDone = (ctx: Ctx) => ctx.params.laps !== undefined && ctx.memory.laps >= ctx.params.laps;
const glassHeld = (ctx: Ctx) => count(ctx, MOLTEN_GLASS_ID) + count(ctx, ORB_ID);

/** The glass and orbs the walks leave are worked standing: without a carry, when the pack lacks room, and at the end. */
function mustBlow(ctx: Ctx): boolean {
    if (glassHeld(ctx) === 0) return false;
    if (lapsDone(ctx)) return true;
    if (stageOf(ctx) !== 'pick') return false;
    const free = INVENTORY_SLOTS - ctx.state().inventory.length;
    return !ctx.carry || free < seaweedWanted(ctx) - count(ctx, SEAWEED_ID);
}

function* glassWalk(ctx: Ctx, to: { x: number; z: number }, tolerance: number): Op<string | null> {
    if (ctx.distanceTo(to.x, to.z) <= tolerance) return null;
    const w = yield* walkTo(ctx, to.x, to.z, tolerance, { reserveTicks: OP_MAX_TICKS });
    return w.ok ? null : w.message;
}

/** Walks to the station's stand tile and runs `op` on the loc `name` beside it, counting failures. */
function* atStation(
    ctx: Ctx,
    stand: { x: number; z: number },
    what: string,
    is: (loc: NearbyLoc) => boolean,
    op: (loc: NearbyLoc) => Op<{ ok: true } | { ok: false; message: string }>,
): Op<Outcome> {
    const failed = yield* glassWalk(ctx, stand, STATION_REACH);
    if (failed) return GLASS_FAILS.miss(ctx, failed);
    const loc = ctx
        .state()
        .nearbyLocs.filter(l => is(l) && Math.max(Math.abs(l.x - stand.x), Math.abs(l.z - stand.z)) <= 3)
        .sort((a, b) => a.distance - b.distance)[0];
    if (!loc) return GLASS_FAILS.miss(ctx, `no ${what} at (${stand.x},${stand.z})`);
    const r = yield* op(loc);
    if (r.ok) {
        GLASS_FAILS.clear(ctx);
        return;
    }
    yield* log(`glass step failed at ${loc.name}: ${r.message}`);
    return GLASS_FAILS.miss(ctx, r.message);
}

function* pickSeaweed(ctx: Ctx): Op<Outcome> {
    const have = count(ctx, SEAWEED_ID);
    if (have >= seaweedWanted(ctx)) {
        ctx.memory.stage = 'cook';
        return;
    }
    if (ctx.inventoryFull()) return { fail: 'inventory full: no room for seaweed' };
    if (ctx.distanceTo(GLASS_SPOTS.seaweed.x, GLASS_SPOTS.seaweed.z) > AT_SEAWEED) {
        const failed = yield* glassWalk(ctx, GLASS_SPOTS.seaweed, 3);
        if (failed) return GLASS_FAILS.miss(ctx, failed);
        return;
    }
    const lying = (s: BotWorldState, t: Spawn) =>
        s.groundItems.find(g => g.id === SEAWEED_ID && g.x === t.x && g.z === t.z && mayTake(s, g));
    const spawn = SEAWEED_TOUR.find(t => lying(ctx.state(), t));
    if (!spawn) {
        if (have >= SHORT_LAP) {
            ctx.memory.stage = 'cook';
            return;
        }
        return yield* waitForRespawn(ctx, {
            since: { get: () => ctx.memory.noSpawnSince, set: t => (ctx.memory.noSpawnSince = t) },
            giveUpTicks: SEAWEED_GIVE_UP_TICKS,
            chunkTicks: SEAWEED_WAIT_CHUNK_TICKS,
            label: 'seaweed respawn',
            until: s => SEAWEED_TOUR.some(t => lying(s, t)),
            log: 'no seaweed up, waiting for a respawn',
            watch: ctx.memory.watch,
            seen: () => undefined,
            target: 'seaweed',
            area: undefined,
        });
    }
    ctx.memory.noSpawnSince = null;
    if (spawn.stand) {
        const failed = yield* glassWalk(ctx, spawn.stand, 0);
        if (failed) return GLASS_FAILS.miss(ctx, failed);
    }
    const item = lying(ctx.state(), spawn);
    if (!item) return;
    const r = yield* pickup(ctx, item);
    if (r.ok) {
        GLASS_FAILS.clear(ctx);
        return;
    }
    if (r.reason === 'taken-by-other') return;
    yield* log(`pickup of seaweed at (${spawn.x},${spawn.z}) failed: ${r.message}`);
    return GLASS_FAILS.miss(ctx, r.message);
}

const glassSteps: Step<CraftParams, CraftMemory>[] = [
    {
        name: 'glass-finish',
        when: ctx => glass(ctx) && lapsDone(ctx) && glassHeld(ctx) === 0,
        run: ctx => ({ done: `made and blew the glass of ${ctx.memory.laps} laps` }),
    },
    {
        name: 'blow',
        when: ctx => glass(ctx) && mustBlow(ctx),
        *run(ctx) {
            const queue = ctx.carry ?? (ctx.memory.queue ??= new HeldQueue(blowing()));
            if (!queue.hasWork(ctx.state()))
                return { fail: `cannot blow or drop the ${glassHeld(ctx)} glass and orbs held` };
            yield* workQueue(ctx, queue);
        },
    },
    {
        name: 'pick',
        when: inStage('pick'),
        run: pickSeaweed,
    },
    {
        name: 'cook',
        when: inStage('cook'),
        *run(ctx) {
            if (count(ctx, SEAWEED_ID) === 0) {
                ctx.memory.stage = 'fill';
                return;
            }
            ctx.memory.stage = 'cook';
            return yield* atStation(
                ctx,
                GLASS_SPOTS.range,
                'range',
                l => /^(range|stove)$/i.test(l.name),
                range => useEachOnLoc(ctx, SEAWEED_ID, range),
            );
        },
    },
    {
        name: 'fill',
        when: inStage('fill'),
        *run(ctx) {
            if (count(ctx, BUCKET_ID) === 0 || count(ctx, SAND_ID) >= count(ctx, SODA_ASH_ID)) {
                ctx.memory.stage = 'smelt';
                return;
            }
            ctx.memory.stage = 'fill';
            return yield* atStation(
                ctx,
                GLASS_SPOTS.sand,
                'sand pit',
                l => /^sand ?pit$/i.test(l.name),
                pit => useEachOnLoc(ctx, BUCKET_ID, pit),
            );
        },
    },
    {
        name: 'smelt',
        when: inStage('smelt'),
        *run(ctx) {
            if (count(ctx, SAND_ID) === 0 || count(ctx, SODA_ASH_ID) === 0) {
                ctx.memory.stage = 'pick';
                ctx.memory.laps++;
                yield* log(`lap ${ctx.memory.laps} done`);
                return;
            }
            ctx.memory.stage = 'smelt';
            return yield* atStation(
                ctx,
                GLASS_SPOTS.furnace,
                'furnace',
                l => l.id === FURNACE_ID,
                furnace => useEachOnLoc(ctx, SAND_ID, furnace),
            );
        },
    },
];

export default defineTask({
    name: 'crafting',
    description:
        "Shapes soft clay into `product` on a potter's wheel, one by one. " +
        'Any clay with a bucket, jug or bowl of water is first softened, and with `fire` the unfired products are fired in a pottery oven. ' +
        'Stops when no soft clay, softenable clay or unfired product is left. With `method` "glass" it loops the Entrana glass orbs instead, until `laps` or stopped. ' +
        `${UNDER_ATTACK_NOTE.replace(/\.$/, '')} (not on Entrana, where the glass loop walks on). ` +
        'Does not use the spinning wheel, leather or gems.',
    rules: [
        'Needs the Crafting level for the product and the wheel within reach, but only when something is left to shape (soft clay, or clay with water); to fire, it needs the oven within reach. With `area` it walks there when far away; without it the wheel and oven must already be reachable nearby, or it refuses.',
        'Each soften uses up one filled water container (bucket, jug or bowl of water), so bring one per clay.',
        'Refuses when there is nothing to craft: no soft clay, no clay with water and, with `fire`, no unfired product.',
        `\`method\` "glass" ignores \`product\`, \`fire\` and \`area\`. It needs Crafting ${ORB_LEVEL}, ${GLASS_MIN_HITPOINTS} Hitpoints (a bear wanders the seaweed), to be on Entrana with a glassblowing pipe and buckets (${SEAWEED_TOUR.length} make a full lap), and fails after ${SEAWEED_GIVE_UP_TICKS} ticks with no seaweed up.`,
        'Give its plan phase `carry: blowing()` so the orbs are blown and dropped on the walks; without it they are blown standing.',
    ],
    spots: [
        'Barbarian Village wheels (3087,3409) and oven (3084,3407), ground floor, no gate.',
        'Glass: Entrana seaweed spawns (2803-2810, 3380-3388), range (2821,3352), sand pit (2817,3343), furnace (2832,3351); the pipe lies at (2822,3355). Used by the entrana-glass plan.',
        'Clay is mined at the Varrock south-east mine (3180,3372) and at Rimmington (2986,3239); water comes from a well or fountain, and a bucket from the Lumbridge General Store for 2 gp.',
    ],
    params: Params,
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: [...SILENT, GLASS_FAILS, SEAWEED_GIVE_UP_TICKS],
    memory: (): CraftMemory => ({ stage: null, laps: 0, noSpawnSince: null, queue: null, watch: newAreaWatch() }),
    // A dark bear wanders the seaweed, so the glass loop walks on while attacked; the low-HP guard still acts.
    guards: [{ ...underAttackGuard, when: (s, run) => !onEntrana(s) && underAttackGuard.when(s, run) }],
    startInCombat: params => params.method === 'glass',
    diagnostics: ctx => (ctx.params.method === 'glass' ? { diagnostics: { laps: ctx.memory.laps } } : {}),

    preflight(ctx) {
        const s = ctx.state();
        if (ctx.params.method === 'glass') {
            const low = refuseSkillLevel(s, 'Crafting', ORB_LEVEL, 'unpowered orb');
            if (low) return low;
            const hp = findSkill(s, 'Hitpoints')?.baseLevel ?? 0;
            if (hp < GLASS_MIN_HITPOINTS)
                return `glass needs ${GLASS_MIN_HITPOINTS} Hitpoints for the bear at the seaweed, bot has ${hp}`;
            if (!onEntrana(s)) return 'glass: not on Entrana (sail from the Port Sarim monk with nothing worn)';
            if (countItemId(s, PIPE_ID) === 0) return 'no glassblowing pipe in inventory';
            if (countItemId(s, BUCKET_ID) + countItemId(s, SAND_ID) === 0) return 'no bucket in inventory';
            return null;
        }
        const product = ctx.params.product;
        const shaping = toShape(s);
        const firing = toFire(ctx, product);
        if (shaping + firing === 0) {
            return ctx.params.fire
                ? `nothing to craft: no soft clay, no clay with a bucket/jug/bowl of water, no ${POTTERY[product].unfired}`
                : 'nothing to craft: no soft clay, and no clay with a bucket/jug/bowl of water';
        }
        const level = craftingLevel(s);
        if (shaping > 0 && level < POTTERY[product].level)
            return `${product} needs crafting ${POTTERY[product].level}, bot has ${level}`;
        if (ctx.params.area) return refuseArea(ctx.params.area);
        // Without an area the task works where the bot stands: soften spends the water, so check the stations first.
        if (shaping > 0 && !findStation(s, WHEEL))
            return "no reachable potter's wheel nearby (pass `area` at the wheel)";
        if (ctx.params.fire && !findStation(s, OVEN))
            return 'no reachable pottery oven nearby (pass `area` at the oven)';
        return null;
    },

    steps: [
        ...glassSteps,
        {
            name: 'finish',
            when: ctx => toShape(ctx.state()) + toFire(ctx, ctx.params.product) === 0,
            *run(ctx) {
                const left = countItems(ctx.state(), CLAY);
                if (left === 0) return { done: 'nothing left to craft' };
                // The RESULT line has no data field: the count is in the message and the run log.
                yield* log(`${left} clay left over`, { leftoverClay: left });
                return { done: `nothing left to craft; ${left} clay left, no water to soften it` };
            },
        },
        returnToAreaStep<CraftParams>(params => params.area),
        {
            name: 'soften',
            when: ctx => softenable(ctx.state()) > 0,
            *run(ctx) {
                const r = yield* soften(ctx);
                if (r.ok) {
                    SOFTEN_FAILS.clear(ctx);
                    return;
                }
                yield* log(`soften failed: ${r.message}`);
                return SOFTEN_FAILS.miss(ctx, r.message);
            },
        },
        {
            name: 'shape',
            when: ctx => softClay(ctx.state()) > 0,
            run: ctx =>
                workAtStation(ctx, {
                    verb: 'shape',
                    fails: SHAPE_FAILS,
                    station: WHEEL,
                    noun: "potter's wheel",
                    op: wheel => shape(ctx, wheel, ctx.params.product),
                    // The level, the wheel's owner and the menu's products will not change by retrying.
                    fatal: ['level-too-low', 'not-allowed', 'no-product'],
                }),
        },
        {
            name: 'fire',
            when: ctx => toFire(ctx, ctx.params.product) > 0,
            run: ctx =>
                workAtStation(ctx, {
                    verb: 'fire',
                    fails: FIRE_FAILS,
                    station: OVEN,
                    noun: 'pottery oven',
                    op: oven => fire(ctx, unfiredOf(ctx.params.product), oven),
                    fatal: ['not-allowed'],
                }),
        },
    ],
});
