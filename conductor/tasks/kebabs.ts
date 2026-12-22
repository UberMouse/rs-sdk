import { z } from 'zod/v4';
import type { NearbyNpc } from '../../sdk/types';
import { approach, npcTarget } from '../actions/approach';
import {
    BUY_SILENT_TICKS,
    buyKebabs,
    COINS,
    KEBAB,
    kebabMemory,
    kebabRoom,
    type KebabMemory,
    SELLER,
} from '../actions/kebab';
import { log, ticks } from '../core/op';
import { AtSchema, walkToSpotSilentTicks, walkToSpotStep } from '../lib/spot';
import { failStreak, MISSING_WAIT_TICKS, missingTargetStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { countItems } from '../lib/util';

/** Failed walks or approaches in a row before the task fails. */
const FAIL_LIMIT = 3;
/** The Kebab seller's spawn, inside his shop in Al Kharid. */
export const SELLER_SPOT = { x: 3273, z: 3180, tolerance: 3 };
/** A walk, an approach, and 28 purchases a page at a time. */
const STEP_TIMEOUT_MS = 300_000;
const NO_SELLER = missingTargetStreak('noSeller');
const REACH_FAILS = failStreak({ name: 'reachFails', limit: FAIL_LIMIT, worstTicks: BUY_SILENT_TICKS });

const Params = z.object({
    count: z
        .number()
        .int()
        .positive()
        .max(28)
        .optional()
        .describe('Kebabs to end holding; omit to buy until the pack is full or the coins are spent.'),
    at: AtSchema.default(SELLER_SPOT).describe('Where to look for the Kebab seller when none is in view.'),
});

type KebabParams = z.infer<typeof Params>;
type Ctx = TaskContext<KebabParams, KebabMemory>;

const seller = (ctx: Ctx): NearbyNpc | undefined =>
    ctx
        .state()
        .nearbyNpcs.filter(n => SELLER.test(n.name))
        .sort((a, b) => a.distance - b.distance)[0];
const held = (ctx: Ctx) => countItems(ctx.state(), KEBAB);
/** Kebabs still wanted that the pack and the purse can take. */
const toBuy = (ctx: Ctx) => Math.min((ctx.params.count ?? Infinity) - held(ctx), kebabRoom(ctx.state()));

const walk = walkToSpotStep<KebabParams, KebabMemory>(FAIL_LIMIT);

export default defineTask({
    name: 'kebabs',
    description:
        'Buys kebabs from the Kebab seller in Al Kharid for 1 coin each. ' +
        'It walks to him through his door, and answers each conversation in one game tick. Done when `count` are held, or the pack is full or the coins are spent without one.',
    rules: ['Coins and a free slot (or a purse of exactly the kebabs to buy) are needed to start.'],
    spots: ['The plan kebab-stock banks them; heal by Hitpoints level in learnings/food.md.'],
    outcomes: { 'no-coins': 'The coins ran out before `count` kebabs were held.' },
    params: Params,
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: [REACH_FAILS, NO_SELLER, walkToSpotSilentTicks(FAIL_LIMIT)],
    memory: kebabMemory,
    // The task answers the seller's pages itself.
    allow: ['dialog'],

    preflight(ctx) {
        const { count } = ctx.params;
        if (count !== undefined && held(ctx) >= count) return null;
        if (countItems(ctx.state(), COINS) === 0) return 'no coins for a kebab';
        return kebabRoom(ctx.state()) === 0 ? 'no room for a kebab' : null;
    },

    steps: [
        {
            name: 'finish',
            when: ctx => toBuy(ctx) <= 0,
            run(ctx) {
                const { count } = ctx.params;
                const done = `${held(ctx)} kebabs held`;
                if (count !== undefined && held(ctx) < count && countItems(ctx.state(), COINS) === 0)
                    return { fail: `the coins ran out with ${done} of ${count}`, code: 'no-coins' };
                return { done };
            },
        },
        { ...walk, when: (ctx: Ctx) => !seller(ctx) && walk.when(ctx) },
        {
            name: 'buy',
            when: () => true,
            *run(ctx: Ctx) {
                const npc = seller(ctx);
                if (!npc) {
                    yield* ticks(MISSING_WAIT_TICKS);
                    return NO_SELLER.missWith(ctx, 'no Kebab seller in view');
                }
                NO_SELLER.clear(ctx);
                const near = yield* approach(ctx, npc.name, npcTarget(ctx, npc.index), {
                    reserveTicks: BUY_SILENT_TICKS,
                });
                if (!near.ok) {
                    yield* log(`approach failed: ${near.message}`);
                    return REACH_FAILS.missWith(ctx, near.message);
                }
                const before = held(ctx);
                const r = yield* buyKebabs(ctx, npc.index, toBuy(ctx), ctx.memory);
                if (held(ctx) > before) REACH_FAILS.clear(ctx);
                if (r.ok || r.reason === 'no-coins' || r.reason === 'no-room') return;
                yield* log(`buying failed: ${r.message}`, { reason: r.reason });
                if (r.reason === 'no-sale') return { fail: r.message };
                return REACH_FAILS.missWith(ctx, r.message);
            },
        },
    ],
});
