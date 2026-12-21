import { z } from 'zod/v4';
import type { BotWorldState, GroundItem } from '../../sdk/types';
import { PICKUP_GRACE_TICKS, PICKUP_WAIT_TICKS, pickup } from '../actions/pickup';
import { walkTo } from '../actions/walk';
import { log, type Op, ticks } from '../core/op';
import { areaWatchReport, type AreaWatch, newAreaWatch, outsideSighting, trackIdle } from '../lib/area-watch';
import { AreaSchema, inArea, refuseArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS, walkToArea } from '../lib/area';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { countItems, exactName, INVENTORY_SLOTS, TICK_MS } from '../lib/util';
import { foodCount } from '../lib/interrupts';
import { failStreakTicks } from '../lib/watchdog';
import { WILDERNESS_MAX_WORK_LEVEL, wildernessFoodRefusal, wildernessWorkRefusal } from '../lib/wilderness';

const FAIL_LIMIT = 3;
/** Ticks to wait for a spawn to reappear before looking again. */
const WAIT_TICKS = 5;
/** The longest wait the param allows: 300 s. */
const MAX_WAIT_TICKS = 750;
/** The wait when the param is left out: 90 s. */
const DEFAULT_WAIT_TICKS = 225;
/** Walking to a far area outlasts the default step timeout. */
const STEP_TIMEOUT_MS = 120_000;

/**
 * An item the client cannot route onto (a spawn on a Table, `reachable: false`) is taken from a tile beside it:
 * the server accepts a Take from a cardinally adjacent tile with no wall between. These are the four sides.
 */
const STANDS = [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
] as const;

/**
 * The engine's no-progress watchdog must outlast the longest allowed wait, so the task's own give-up fires first. The
 * pickup count stays hand-written (its limit depends on the item); an attempt takes at most the pickup wait and grace.
 */
const SILENT = [
    MAX_WAIT_TICKS,
    WALK_TO_AREA_SILENT_TICKS,
    failStreakTicks(Math.max(FAIL_LIMIT, STANDS.length), PICKUP_WAIT_TICKS + PICKUP_GRACE_TICKS),
];
const Params = z.object({
    area: AreaSchema.describe('Where to pick up: the bot walks here, and only ground items inside it are taken.'),
    items: z
        .array(
            z.object({
                item: z
                    .string()
                    .min(1)
                    .describe('The ground item to take, by its whole name compared case-insensitively.'),
                count: z
                    .number()
                    .int()
                    .positive()
                    .default(1)
                    .describe('How many of it the inventory must hold, counting any held before the run.'),
            }),
        )
        .min(1)
        .describe('The ground items to hold in the inventory; the run ends done once each count is held.'),
    maxWaitTicks: z
        .number()
        .int()
        .positive()
        .max(MAX_WAIT_TICKS)
        .default(DEFAULT_WAIT_TICKS)
        .describe(
            'Give up when a wanted item has not appeared in the area for this many ticks. Ground spawns respawn in about 100 ticks.',
        ),
    ignoreAttackers: z
        .boolean()
        .default(false)
        .describe(
            'Keep taking items while monsters fight the bot (a hit or two from weak ones, the low-HP guard eats), instead of failing `attacked` at once. For a spawn among monsters that hunt the bot.',
        ),
    wilderness: z
        .boolean()
        .default(false)
        .describe(
            `Opt in to the underground Wilderness (the Edgeville dungeon, z >= 9920, down to Wilderness level ${WILDERNESS_MAX_WORK_LEVEL}): the Wilderness guard stands down (death still ends the run), food must be held at the start, and being attacked does not end the run (the monsters there hunt the bot while it takes the spawn).`,
        ),
});

type PickupParams = z.infer<typeof Params>;
interface PickupMemory {
    /** The tick the bot first found none of the wanted item in the area, until it finds one again. */
    noItemSinceTick: number | null;
    /** Index into STANDS of the side to stand on next: advanced after each refused take or unwalkable side, reset on a pickup or when the item is gone. */
    standTries: number;
    /** Idle ticks and the ones with the item in view outside the area (diagnostic, lib/area-watch.ts). */
    areaWatch: AreaWatch;
}
type Ctx = TaskContext<PickupParams, PickupMemory>;

/** Failures in a row that end the run: one per side for a blocked-tile item, FAIL_LIMIT otherwise. */
const failLimit = (blocked: boolean) => (blocked ? STANDS.length : FAIL_LIMIT);

const held = (state: BotWorldState, name: string) => countItems(state, exactName(name));

/** The first wanted item still short of its count. */
const missing = (ctx: Ctx) => ctx.params.items.find(w => held(ctx.state(), w.item) < w.count);

/**
 * Walks to the tile beside a blocked-tile `item` that the take is tried from: the four sides in a fixed order
 * (north first), the next one after each refusal. Returns a failure message, or null once the bot
 * stands there. A side with a wall or another table on it is unwalkable and is skipped here.
 */
function* standBeside(ctx: Ctx, item: GroundItem): Op<string | null> {
    const me = ctx.state().player;
    if (!me) return 'no player state';
    const [dx, dz] = STANDS[ctx.memory.standTries % STANDS.length] ?? STANDS[0];
    const side = { x: item.x + dx, z: item.z + dz };
    if (me.worldX === side.x && me.worldZ === side.z) return null;
    const walked = yield* walkTo(ctx, side.x, side.z, 0, { reserveTicks: PICKUP_WAIT_TICKS + PICKUP_GRACE_TICKS });
    if (walked.ok) return null;
    ctx.memory.standTries += 1;
    yield* log(`walk beside ${item.name} to (${side.x},${side.z}) failed: ${walked.message}`);
    return walked.message;
}

/**
 * Nothing wanted on the ground in the area: fail when the inventory is full, walk in when the bot is just
 * outside it, otherwise wait for a respawn and fail after maxWaitTicks without one.
 */
function* waitForSpawn(ctx: Ctx, want: string): Op<Outcome> {
    const { area, maxWaitTicks } = ctx.params;
    if (ctx.inventoryFull()) return { fail: 'inventory is full' };
    // Only the radius..radius+WORK_REACH strip: returnToAreaStep handles anything farther out.
    if (ctx.distanceTo(area.x, area.z) > area.radius) {
        const failure = yield* walkToArea(ctx, area);
        if (failure) return { fail: failure };
        return;
    }
    const now = ctx.state().tick;
    if (ctx.memory.noItemSinceTick === null) {
        ctx.memory.noItemSinceTick = now;
        yield* log(`no ${want} in the area, waiting for a respawn`);
    }
    if (now - ctx.memory.noItemSinceTick >= maxWaitTicks) {
        // Reasons stay in seconds, as plans and logs have always read them.
        return { fail: `no ${want} appeared in the area within ${(maxWaitTicks * TICK_MS) / 1000}s` };
    }
    const seen = (s: BotWorldState) => outsideSighting(s, area, s.groundItems, g => exactName(want).test(g.name));
    yield* trackIdle(ctx, ctx.memory.areaWatch, seen, ticks(WAIT_TICKS));
}

export default defineTask({
    name: 'pickup',
    description:
        'Picks up named ground items in an area. ' +
        'It walks there and takes items until the inventory holds each count, waiting up to `maxWaitTicks` for respawns. An item on a blocked tile (a spawn on a Table: Panning tray, kitchen pot) is taken from ' +
        'an adjacent tile once nothing reachable is left; a take the server refuses ("I can\'t reach that") counts as a failed pickup. ' +
        'Fails if attacked, or if the inventory is full when nothing wanted is on the ground in the area. ' +
        'Refuses areas reaching the Wilderness unless `wilderness`.',
    rules: ['The inventory needs a free slot for each entry of `items`.'],
    outcomes: { attacked: 'The bot was in combat while picking up.' },
    spots: [
        'Panning tray on a Table: `area` {x:3369,z:3379,radius:4}.',
        'Pot (kitchen): `area` {x:3210,z:3212,radius:3}.',
        'Knife (SE of Lumbridge castle): `area` {x:3224,z:3202,radius:4}.',
    ],
    params: Params,
    diagnostics: ctx => areaWatchReport(ctx.memory.areaWatch, ctx.params.area),
    memory: (): PickupMemory => ({ noItemSinceTick: null, standTries: 0, areaWatch: newAreaWatch() }),
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,

    preflight(ctx) {
        const s = ctx.state();
        const slotsFree = INVENTORY_SLOTS - s.inventory.length;
        const need = ctx.params.items.length;
        if (slotsFree < need) return `${slotsFree} free inventory slots, need up to ${need} for new items`;
        if (ctx.params.wilderness)
            return (
                wildernessWorkRefusal(ctx.params.area) ?? wildernessFoodRefusal(foodCount(s), 1, 'a Wilderness pickup')
            );
        return refuseArea(ctx.params.area);
    },
    allowWilderness: params => params.wilderness,

    steps: [
        {
            name: 'finish',
            when: ctx => !missing(ctx),
            run: () => ({ done: 'holding every requested item' }),
        },
        {
            name: 'attacked',
            when: ctx => !ctx.params.wilderness && !ctx.params.ignoreAttackers && !!ctx.state().player?.combat.inCombat,
            run(ctx) {
                const p = ctx.state().player;
                return { fail: `attacked while picking up at (${p?.worldX},${p?.worldZ})`, code: 'attacked' };
            },
        },
        returnToAreaStep<PickupParams>(params => params.area),
        {
            name: 'pickup',
            when: () => true,
            *run(ctx) {
                const want = missing(ctx);
                if (!want) return;
                const pattern = exactName(want.item);
                // Items that route first; one on a blocked tile only when none does (a refused take still fails).
                const item = ctx
                    .state()
                    .groundItems.filter(g => pattern.test(g.name) && inArea(ctx.params.area, g))
                    .sort(
                        (a, b) =>
                            Number(a.reachable === false) - Number(b.reachable === false) || a.distance - b.distance,
                    )[0];
                if (!item) {
                    ctx.memory.standTries = 0;
                    return yield* waitForSpawn(ctx, want.item);
                }
                ctx.memory.noItemSinceTick = null;
                const blocked = item.reachable === false;
                if (blocked) {
                    const stood = yield* standBeside(ctx, item);
                    if (stood) {
                        const fails = ctx.streak('pickupFails');
                        if (fails.add() >= failLimit(true))
                            return { fail: `${STANDS.length} sides beside ${item.name} failed (last: ${stood})` };
                        return;
                    }
                }
                const picked = yield* pickup(ctx, item);
                const fails = ctx.streak('pickupFails');
                if (picked.ok) {
                    fails.reset();
                    ctx.memory.standTries = 0;
                    return;
                }
                yield* log(`pickup of ${item.name} at (${item.x},${item.z}) failed: ${picked.message}`);
                // A take refused from this side (a wall between) is tried from the next side.
                if (blocked && picked.reason === 'cant-reach') ctx.memory.standTries += 1;
                const limit = failLimit(blocked);
                if (fails.add() >= limit) return { fail: `${limit} pickups in a row failed (last: ${picked.message})` };
            },
        },
    ],
});
