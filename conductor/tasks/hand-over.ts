import { z } from 'zod/v4';
import {
    goodsText,
    handOver,
    type HandOver,
    type HandOverResult,
    REQUEST_TICKS,
    TRADE_TICKS,
} from '../actions/hand-over';
import type { Outcome } from '../core/op';
import { AreaSchema, refuseArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS } from '../lib/area';
import { PARTNER_ENV, partnerName } from '../lib/env';
import { HANDED_OVER, heldOf, questOfItem } from '../lib/partner';
import { failStreak } from '../lib/streak';
import { stuckWindowMs } from '../lib/stuck-window';
import { defineTask, type TaskContext } from '../lib/task';
import type { ReasonOf } from '../actions/context';

/** The longest wait for the partner one run takes. */
export const MAX_PATIENCE_TICKS = 1500;
const DEFAULT_PATIENCE_TICKS = 300;
/** Ticks a try takes beyond the wait: the trade itself, and the closing of it. */
const SLACK_TICKS = TRADE_TICKS + 30;

const Goods = z
    .array(
        z.object({
            item: z.enum(HANDED_OVER).describe("The partner item, by the game's own name for it."),
            count: z.number().int().min(1).max(2).default(1).describe('How many of it, exactly.'),
        }),
    )
    .default([]);

const Params = z.object({
    area: AreaSchema.describe('Where the two accounts meet: the bot waits for its partner here.'),
    give: Goods.describe('What the bot hands over, all of it in its pack.'),
    get: Goods.describe('What the bot must be offered for it: exactly this, or the trade is declined.'),
    waitTicks: z
        .number()
        .int()
        .min(REQUEST_TICKS.second)
        .max(MAX_PATIENCE_TICKS)
        .default(DEFAULT_PATIENCE_TICKS)
        .describe('How long to wait at the meeting place for the partner to come and answer, over all tries.'),
});
type Params = z.infer<typeof Params>;
interface Memory {
    /** What the pack held of the goods before the first try, so that a trade made as the step was cut off is seen. */
    before: Map<string, number> | null;
    /** The tick the waiting began at the meeting place. */
    since: number | null;
}
type Ctx = TaskContext<Params, Memory>;

/** Trades that opened and were not made; the wait for the partner is bounded by `waitTicks` instead. */
const TRADES = failStreak({ name: 'trades', limit: 4, worstTicks: SLACK_TICKS, what: 'trades' });

const goods = (p: Params) => [...p.give, ...p.get];
const isMade = (ctx: Ctx): boolean => {
    const { before } = ctx.memory;
    if (!before) return false;
    const s = ctx.state();
    const moved = (list: Params['give'], sign: 1 | -1) =>
        list.every(g => heldOf(s, g.item) === before.get(g.item)! + sign * g.count);
    return moved(ctx.params.give, -1) && moved(ctx.params.get, 1);
};

/** No use trying again: a fault of the plan, or a client that sends nothing. */
const FINAL: readonly ReasonOf<HandOverResult>[] = ['bad-deal', 'not-held', 'send-failed'];

export default defineTask({
    name: 'hand-over',
    description:
        "Trades quest items with the account's one partner, for Shield of Arrav and Heroes' Quest. " +
        'It waits in `area` for the partner, asks him to trade, and accepts only while his side holds exactly `get` and its own exactly `give`, on both screens; anything else is declined, and nobody else is ever asked or answered. ' +
        'Done once the goods have changed hands. Any other item in a trade would end the Iron Man status of both accounts for good, so this is the only task that trades with a player.',
    rules: [
        `The partner is the account named by ${PARTNER_ENV} in the bot's own bot.env (his names this one); no param can name another.`,
        'Both accounts run it at the same place, the `give` of the one being the `get` of the other.',
        "`give` and `get` together name one item at least, and its quest must have been started; Grip's keyring is not among them, as he drops it for everyone.",
    ],
    outcomes: {
        'no-partner': 'The partner did not come, or did not answer, within `waitTicks`.',
        'wrong-offer': 'Trades with the partner opened, but his side was never the one agreed.',
        'pack-full': 'The pack has no room for what the partner gives.',
    },
    params: Params,
    memory: (): Memory => ({ before: null, since: null }),
    silent: [MAX_PATIENCE_TICKS + SLACK_TICKS, TRADES, WALK_TO_AREA_SILENT_TICKS],
    stepTimeoutMs: stuckWindowMs(MAX_PATIENCE_TICKS + SLACK_TICKS),
    waits: true,

    preflight(ctx) {
        const s = ctx.state();
        const all = goods(ctx.params);
        if (!partnerName()) return `no partner account: ${PARTNER_ENV} is not set in the bot's bot.env`;
        if (!all.length) return 'nothing to hand over: give and get are both empty';
        const lacking = ctx.params.give.filter(g => heldOf(s, g.item) < g.count);
        if (lacking.length) return `not in the pack: ${goodsText(lacking)}`;
        const idle = all.find(g => (questOfItem(s, g.item) ?? 'none') === 'none');
        if (idle) return `the quest of ${idle.item} is not started`;
        return refuseArea(ctx.params.area);
    },

    steps: [
        {
            name: 'made',
            when: isMade,
            run: ctx => ({ done: `gave ${goodsText(ctx.params.give)}, got ${goodsText(ctx.params.get)}` }),
        },
        returnToAreaStep<Params>(p => p.area),
        {
            name: 'hand-over',
            when: () => true,
            *run(ctx) {
                const m = ctx.memory;
                m.before ??= new Map(goods(ctx.params).map(g => [g.item, heldOf(ctx.state(), g.item)]));
                m.since ??= ctx.state().tick;
                const left = ctx.params.waitTicks - (ctx.state().tick - m.since);
                const { give, get, area } = ctx.params;
                const deal: HandOver = { partner: partnerName()!, give, get, area };
                const r = yield* handOver(ctx, deal, Math.max(1, left));
                return r.ok ? { done: r.message } : failed(ctx, r);
            },
        },
    ],
});

function failed(ctx: Ctx, r: Extract<HandOverResult, { ok: false }>): Outcome {
    if (r.reason === 'no-partner' || r.reason === 'no-answer') return { fail: r.message, code: 'no-partner' };
    if (r.reason === 'no-room') return { fail: r.message, code: 'pack-full' };
    if (FINAL.includes(r.reason)) return { fail: r.message };
    // Back to the place first; `waitTicks` bounds how often.
    if (r.reason === 'strayed') return undefined;
    // The items may have landed after all: `made` looks first.
    const out = TRADES.miss(ctx, r.message);
    return out && (r.reason === 'wrong-offer' ? { ...out, code: 'wrong-offer' } : out);
}
