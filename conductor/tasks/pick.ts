import { z } from 'zod/v4';
import { PICK_OPTION, PICK_WAIT_TICKS, pick } from '../actions/pick';
import { AreaSchema, refuseArea } from '../lib/area';
import { counted, gathering, type GatherMemory } from '../lib/gather';
import { UNDER_ATTACK_NOTE } from '../lib/interrupts';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { countItems, exactName, ticksToSeconds } from '../lib/util';

/** Ticks with no pickable loc at all before failing (40 s); above flax's 10-tick respawn (pickables.rs2 loc_del(10)). */
const NO_LOC_GIVE_UP_TICKS = 100;
/** Consecutive failed picks (timeouts, refused sends) before the task fails. */
const PICK_FAIL_LIMIT = 8;
/** Consecutive picks that ended with the plant gone and nothing gained (another picker, a click that never ran). */
const GONE_FAIL_LIMIT = 20;
// Nothing changes while a pick times out: PICK_WAIT_TICKS each.
const PICK_FAILS = failStreak({
    name: 'pickFails',
    limit: PICK_FAIL_LIMIT,
    worstTicks: PICK_WAIT_TICKS,
    what: 'picks',
});
// A pick that ends with the plant gone waited at most PICK_WAIT_TICKS.
const GONE_FAILS = failStreak({
    name: 'goneFails',
    limit: GONE_FAIL_LIMIT,
    worstTicks: PICK_WAIT_TICKS,
});

const Params = z.object({
    loc: z
        .string()
        .min(1)
        .describe(
            'The pickable loc to pick, by its whole name as the game shows it, compared case-insensitively, e.g. "Flax".',
        ),
    item: z
        .string()
        .min(1)
        .describe(
            'The item one pick gives, by its whole name compared case-insensitively, e.g. "Flax". Counted in the inventory.',
        ),
    count: z
        .number()
        .int()
        .positive()
        .max(28)
        .optional()
        .describe(
            'Stop done once the inventory holds this many of `item`, counting any held before the run. It fails if the inventory fills first. Omitted, it picks until the inventory is full. One click gives one item, about 3 ticks with the step to the next plant.',
        ),
    area: AreaSchema.optional().describe(
        'Where to pick: only plants inside it are picked, and the bot walks back when further than `radius`. Without it the bot picks wherever it stands.',
    ),
});

type PickParams = z.infer<typeof Params>;
type Ctx = TaskContext<PickParams, GatherMemory>;

const held = (ctx: Ctx) => countItems(ctx.state(), exactName(ctx.params.item));

const plants = gathering<PickParams>({
    step: 'pick',
    isTarget: params => {
        const name = exactName(params.loc);
        return l => name.test(l.name) && l.reachable === true && l.options.some(o => PICK_OPTION.test(o));
    },
    target: params => params.loc,
    giveUpTicks: () => NO_LOC_GIVE_UP_TICKS,
    waitLabel: 'respawn',
    maxGiveUpTicks: NO_LOC_GIVE_UP_TICKS,
    streaks: [PICK_FAILS, GONE_FAILS],
    *take(ctx, plant) {
        const picked = yield* pick(ctx, plant, exactName(ctx.params.item));
        if (!picked.ok && picked.reason === 'gone') {
            PICK_FAILS.clear(ctx);
            return GONE_FAILS.missWith(ctx, `${GONE_FAIL_LIMIT} plants in a row vanished before they were picked`);
        }
        GONE_FAILS.clear(ctx);
        return yield* counted(ctx, PICK_FAILS, 'pick', picked);
    },
});

export default defineTask({
    name: 'pick',
    description:
        'Picks items from scenery objects with a "Pick" option, such as flax plants. ' +
        'It picks until the inventory holds `count` of `item`, or is full when `count` is omitted, then ends done ("picked N" / "inventory full: N"); needs nothing carried. ' +
        `A plant may vanish briefly after a pick; the task waits up to ${ticksToSeconds(NO_LOC_GIVE_UP_TICKS)} s for a respawn, then fails "area depleted: no reachable <loc> in radius N for Ns" with \`area\`, "no reachable <loc> nearby for Ns" without. ` +
        UNDER_ATTACK_NOTE,
    rules: ['Refuses an `area` reaching the Wilderness.'],
    outcomes: { 'pack-full': 'The inventory filled with fewer of `item` than wanted.' },
    spots: [
        "Seers' Village flax field: `area` {x:2743,z:3445,radius:10} (the field spans x 2732-2755, z 3433-3456); verified.",
    ],
    params: Params,
    ...plants.task,

    preflight: ctx => refuseArea(ctx.params.area),

    steps: [
        {
            name: 'finish',
            when: ctx => (ctx.params.count !== undefined ? held(ctx) >= ctx.params.count : ctx.inventoryFull()),
            run(ctx) {
                const n = held(ctx);
                if (ctx.params.count !== undefined) return { done: `picked ${n} ${ctx.params.item}` };
                return n === 0
                    ? { fail: `inventory full with no ${ctx.params.item}`, code: 'pack-full' }
                    : { done: `inventory full: ${n} ${ctx.params.item}` };
            },
        },
        {
            name: 'full-short',
            when: ctx => ctx.params.count !== undefined && ctx.inventoryFull(),
            run: ctx => ({
                fail: `inventory full with ${held(ctx)} of ${ctx.params.count} ${ctx.params.item}`,
                code: 'pack-full',
            }),
        },
        ...plants.steps,
    ],
});
