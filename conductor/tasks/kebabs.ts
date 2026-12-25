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
import { walkToSpotSilentTicks, walkToSpotStep } from '../lib/spot';
import { failStreak, MISSING_WAIT_TICKS, missingTargetStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { countItems } from '../lib/util';

/** Failed walks or approaches in a row before the task fails. */
const FAIL_LIMIT = 3;
/** The Kebab seller's spawn, inside his shop in Al Kharid. */
const SELLER_SPOT = { x: 3273, z: 3180, tolerance: 3 };
/** A walk, an approach, and 28 purchases a page at a time. */
const STEP_TIMEOUT_MS = 300_000;
const NO_SELLER = missingTargetStreak('noSeller');
const REACH_FAILS = failStreak({ name: 'reachFails', limit: FAIL_LIMIT, worstTicks: BUY_SILENT_TICKS });

const Params = z.object({});
type KebabParams = z.infer<typeof Params>;
type Ctx = TaskContext<KebabParams, KebabMemory>;

const seller = (ctx: Ctx): NearbyNpc | undefined =>
    ctx
        .state()
        .nearbyNpcs.filter(n => SELLER.test(n.name))
        .sort((a, b) => a.distance - b.distance)[0];
const held = (ctx: Ctx) => countItems(ctx.state(), KEBAB);

const walk = walkToSpotStep<KebabParams, KebabMemory>(FAIL_LIMIT, { at: () => SELLER_SPOT });

export default defineTask({
    name: 'kebabs',
    description:
        'Buys kebabs from the Kebab seller in Al Kharid for 1 coin each. ' +
        'It walks to him through his door, and answers each conversation in one game tick. Done when the pack is full or the coins are spent.',
    rules: ['Coins and a free slot (or a purse of exactly the kebabs to buy) are needed to start.'],
    spots: ['The plan kebab-stock banks them; heal by Hitpoints level in learnings/food.md.'],
    params: Params,
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: [REACH_FAILS, NO_SELLER, walkToSpotSilentTicks(FAIL_LIMIT)],
    memory: kebabMemory,
    // The task answers the seller's pages itself.
    allow: ['dialog'],
    // Food is what it is after: hurt with none, it goes on to the seller instead of resting on the way.
    keepGoingWithoutFood: () => true,

    preflight(ctx) {
        if (countItems(ctx.state(), COINS) === 0) return 'no coins for a kebab';
        return kebabRoom(ctx.state()) === 0 ? 'no room for a kebab' : null;
    },

    steps: [
        {
            name: 'finish',
            when: ctx => kebabRoom(ctx.state()) <= 0,
            run: ctx => ({ done: `${held(ctx)} kebabs held` }),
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
                const r = yield* buyKebabs(ctx, npc.index, kebabRoom(ctx.state()), ctx.memory);
                if (held(ctx) > before) REACH_FAILS.clear(ctx);
                if (r.ok || r.reason === 'no-coins' || r.reason === 'no-room') return;
                yield* log(`buying failed: ${r.message}`, { reason: r.reason });
                if (r.reason === 'no-sale') return { fail: r.message };
                return REACH_FAILS.missWith(ctx, r.message);
            },
        },
    ],
});
