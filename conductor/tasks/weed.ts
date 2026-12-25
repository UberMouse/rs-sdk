import { z } from 'zod/v4';
import { WEED_OPTION, WEED_WAIT_TICKS, weed } from '../actions/weed';
import { AreaSchema, refuseArea } from '../lib/area';
import { counted, gathering, type GatherMemory } from '../lib/gather';
import { UNDER_ATTACK_NOTE } from '../lib/interrupts';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { findSkill } from '../lib/util';

/** Ticks with no herb to weed before failing: above their 50-tick return. */
const NO_HERB_GIVE_UP_TICKS = 100;
const WEED_FAIL_LIMIT = 6;
const HERBLORE = 35;
const SICKLE = /sickle/i;
const WEED_FAILS = failStreak({
    name: 'weedFails',
    limit: WEED_FAIL_LIMIT,
    worstTicks: WEED_WAIT_TICKS,
    what: 'herbs',
});

const Params = z.object({
    count: z
        .number()
        .int()
        .positive()
        .max(127)
        .describe(
            'Herbs to weed in this run, each worth one point of 127 of the approval: about 10 ticks a herb at Herblore 46.',
        ),
    area: AreaSchema.describe('The herb garden: only herbs inside it are weeded.'),
});
type Ctx = TaskContext<z.infer<typeof Params>, GatherMemory>;

/** misc_dummy_heather_normal: "Gardener Gunnhild is already weeding that herb.", for good, though it offers Weed too. */
const GARDENERS = 4675;

const garden = gathering<z.infer<typeof Params>>({
    step: 'weed',
    isTarget: () => l =>
        /^herbs$/i.test(l.name) &&
        l.id !== GARDENERS &&
        l.reachable === true &&
        l.options.some(o => WEED_OPTION.test(o)),
    target: () => 'Herbs to weed',
    giveUpTicks: () => NO_HERB_GIVE_UP_TICKS,
    waitLabel: 'weeds',
    maxGiveUpTicks: NO_HERB_GIVE_UP_TICKS,
    streaks: [WEED_FAILS],
    *take(ctx, herb) {
        const r = yield* weed(ctx, herb);
        if (r.ok) ctx.memory.taken++;
        return yield* counted(ctx, WEED_FAILS, 'weed', r, 'gone');
    },
});

export default defineTask({
    name: 'weed',
    description:
        "Weeds the herb garden of Miscellania with a worn sickle, `count` herbs, for the people's approval (Throne of " +
        'Miscellania and the kingdom after it). Each gives 2.5 Herblore XP and no item. ' +
        UNDER_ATTACK_NOTE,
    rules: [
        `Herblore ${HERBLORE} and a worn sickle, iron or silver (Gardener Gunnhild beside the herbs sells the iron one for 15 coins).`,
        'At full approval (127) the gardener says so and no herb can be weeded.',
    ],
    spots: [
        '{"count":64,"area":{"x":2527,"z":3851,"radius":6}}: from the 25% the quest starts with to the 75% it asks.',
    ],
    params: Params,
    ...garden.task,
    preflight(ctx) {
        const s = ctx.state();
        if ((findSkill(s, 'Herblore')?.baseLevel ?? 1) < HERBLORE) return `weeding needs Herblore ${HERBLORE}`;
        if (!s.equipment.some(e => SICKLE.test(e.name))) return 'weeding needs a worn sickle';
        return refuseArea(ctx.params.area);
    },
    steps: [
        {
            name: 'finish',
            when: (ctx: Ctx) => ctx.memory.taken >= ctx.params.count,
            run: (ctx: Ctx) => ({ done: `weeded ${ctx.memory.taken} herbs` }),
        },
        ...garden.steps,
    ],
});
