// Ported from sdk/actions.ts eatFood @ 4c2069cc0
import type { BotWorldState, InventoryItem } from '../../sdk/types';
import { type Op, send, wait } from '../core/op';
import { countItemId, TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';

/** bot.eatFood's 5s wait for HP or the food count to change, in ticks: the most an eat takes in all. */
export const EAT_WAIT_TICKS = Math.ceil(5000 / TICK_MS);
/**
 * The server ignores an eat sent within 2 ticks of the last one (consume.rs2: `%eat_delay >= map_clock` returns
 * with no message). A caller under fire waits this long per try, so it can send again at once instead of
 * sitting out EAT_WAIT_TICKS while it is hit.
 */
export const EAT_ATTEMPT_TICKS = 3;

/** Ticks after an eat is seen to have landed until the server takes the next one (EAT_ATTEMPT_TICKS). */
export const EAT_DELAY_TICKS = 2;

export type EatResult = { ok: true; hpGained: number } | Failure<'no-option' | 'send-failed' | 'timeout'>;

const hpOf = (s: BotWorldState) => s.player?.hp ?? 0;

/**
 * Sends one eat (or drink) of `food` and waits for nothing: a caller that goes on at once and judges the effect
 * later from the food count.
 */
export function* sendEat(food: InventoryItem): Op<{ ok: true } | Failure<'no-option' | 'send-failed'>> {
    const option =
        food.optionsWithIndex.find(o => /^(eat|drink)$/i.test(o.text)) ??
        food.optionsWithIndex.find(o => /eat|drink/i.test(o.text));
    if (!option) return { ok: false, reason: 'no-option', message: `No eat/drink option on ${food.name}` };
    const sent = yield* send({
        type: 'useInventoryItem',
        slot: food.slot,
        optionIndex: option.opIndex,
        reason: `${option.text} ${food.name}`,
    });
    return sent.success ? { ok: true } : { ok: false, reason: 'send-failed', message: sent.message };
}

/**
 * Eats (or drinks) `food` and waits up to `waitTicks` until one is used up; `hpGained` may be 0 at full HP.
 * Healing items that are drunk (beer, wine) publish Drink rather than Eat; both are accepted.
 */
export function* eat(ctx: ActionContext, food: InventoryItem, waitTicks = EAT_WAIT_TICKS): Op<EatResult> {
    const before = ctx.state();
    const hpBefore = hpOf(before);
    const held = countItemId(before, food.id);
    const sent = yield* sendEat(food);
    if (!sent.ok) return sent;
    // Only the food being used up shows the eat landed: HP alone rises by itself (regeneration, a ring) and ended the
    // wait one tick early under fire, so the next eat went to a slot the eat had just emptied (a client_rejected).
    const w = yield* wait(`eat ${food.name}`, s => countItemId(s, food.id) < held, waitTicks);
    if (w.kind === 'timeout') return { ok: false, reason: 'timeout', message: `Failed to eat ${food.name}` };
    return { ok: true, hpGained: hpOf(w.state) - hpBefore };
}
