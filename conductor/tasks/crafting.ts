import { z } from 'zod/v4';
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import type { Failure } from '../actions/context';
import {
    CLAY,
    fire,
    POTTERY,
    POTTERY_PRODUCTS,
    type PotteryProduct,
    shape,
    SOFT_CLAY,
    soften,
    unfiredOf,
    WATER_SOURCE,
} from '../actions/pottery';
import { log, type Op, type Outcome, wait } from '../core/op';
import { AreaSchema, refuseArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS } from '../lib/area';
import { UNDER_ATTACK_NOTE, underAttackGuard } from '../lib/interrupts';
import { reachableStation, STATION_WAIT_TICKS, walkUpTo } from '../lib/station';
import { failStreak, type PhraseStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { countItems, findSkill } from '../lib/util';
import {
    GLASS_FAILS,
    GLASS_MIN_HITPOINTS,
    type GlassMemory,
    glassSteps,
    newGlass,
    onEntrana,
    ORB_LEVEL,
    refuseGlass,
    SEAWEED_GIVE_UP_TICKS,
    SEAWEED_TOUR,
} from './crafting/glass';
import { ATTEMPT_SILENT_TICKS, FAIL_LIMIT, OP_MAX_TICKS, STEP_TIMEOUT_MS } from './crafting/limits';

const WHEEL = /potter'?s wheel/i;
const OVEN = /pottery oven/i;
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
type Ctx = TaskContext<CraftParams, GlassMemory>;

const craftingLevel = (s: BotWorldState) => findSkill(s, 'Crafting')?.baseLevel ?? 0;

/** Clay the inventory can still soften: as many as there are clays and water containers. */
const softenable = (s: BotWorldState) => Math.min(countItems(s, CLAY), countItems(s, WATER_SOURCE));
const softClay = (s: BotWorldState) => countItems(s, SOFT_CLAY);
/** Items to shape: the soft clay held and what the clay and water can still make. */
const toShape = (s: BotWorldState) => softClay(s) + softenable(s);
const toFire = (ctx: Ctx, product: PotteryProduct) =>
    ctx.params.fire ? countItems(ctx.state(), unfiredOf(product)) : 0;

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
    const seen = yield* wait('station in view', st => reachableStation(st, w.station) !== null, STATION_WAIT_TICKS);
    const station = reachableStation(seen.state, w.station);
    if (!station) {
        return w.fails.missWith(ctx, `no reachable ${w.noun} nearby (pass \`area\` at the ${short})`);
    }
    const walkFailed = yield* walkUpTo(ctx, station, OP_MAX_TICKS);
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
    memory: newGlass,
    // A dark bear wanders the seaweed, so the glass loop walks on while attacked; the low-HP guard still acts.
    guards: [{ ...underAttackGuard, when: (s, run) => !onEntrana(s) && underAttackGuard.when(s, run) }],
    startInCombat: params => params.method === 'glass',
    diagnostics: ctx => (ctx.params.method === 'glass' ? { diagnostics: { laps: ctx.memory.laps } } : {}),

    preflight(ctx) {
        const s = ctx.state();
        if (ctx.params.method === 'glass') return refuseGlass(s);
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
        if (shaping > 0 && !reachableStation(s, WHEEL))
            return "no reachable potter's wheel nearby (pass `area` at the wheel)";
        if (ctx.params.fire && !reachableStation(s, OVEN))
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
