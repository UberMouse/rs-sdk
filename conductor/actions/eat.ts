// Ported from sdk/actions.ts eatFood @ 4c2069cc0
import type { BotWorldState, InventoryItem } from '../../sdk/types';
import { type Op, send, ticks, wait } from '../core/op';
import { countItemId, TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { GAME_MESSAGE_SYSTEM } from './messages';

/** bot.eatFood's 5s wait for HP or the food count to change, in ticks, from the send on. */
export const EAT_WAIT_TICKS = Math.ceil(5000 / TICK_MS);
/**
 * The most one try waits for a caller under fire, so it can send again instead of sitting out EAT_WAIT_TICKS while it
 * is hit: a send lands on the next tick, or one or two later through a lagging client.
 */
export const EAT_ATTEMPT_TICKS = 3;

/**
 * After a bite the server drops the next, with no answer, until 3 ticks later (consume.rs2: `%eat_delay` is
 * `map_clock` + 2 and `%eat_delay >= map_clock` returns). A send on the state of tick T is run on T + 1, so the first one
 * taken is sent on the state 2 ticks after the bite's. A dose holds the player as long (`p_delay(1)`, which drops every
 * item click).
 */
const EAT_DELAY_TICKS = 2;
/** The same after the foods with a `message_delay` of 2 (consume_messages.dbrow), which hold the player a tick longer. */
const SLOW_EAT_DELAY_TICKS = 3;
/**
 * The answer to every food and drink, printed on the tick it is taken, which the item leaving the pack may show a tick
 * later. Cake, pie and pizza block for less: the next bite is then up to 2 ticks later than it could be.
 */
const CONSUMED = /^you (eat|drink|quaff) /i;
const DOSE = /^you drink some of /i;
const SLOW_FOOD =
    /^you eat the .*(karambwan|batta|gnomebowl|crunchies|toad'?s'? legs|spicy worm|king worm|chocolate bomb|worm hole|veg ball)/i;
const POTION = /\(\d\)$/;
/** Whether the food of that display name holds the player the longer time after a bite. */
export const eatsSlowly = (name: string): boolean => SLOW_FOOD.test(`you eat the ${name}`);

/**
 * Ticks to wait before the server takes another eat, or another dose with `potion`, whoever sent the last one; 0 when it
 * takes one now. A potion has no eat delay of its own, so it goes down right after a fish, not after another dose.
 */
export function eatDelayLeft(s: BotWorldState, potion = false): number {
    let left = 0;
    for (const m of s.gameMessages) {
        if (m.type !== GAME_MESSAGE_SYSTEM || m.tick > s.tick || !CONSUMED.test(m.text)) continue;
        const slow = SLOW_FOOD.test(m.text);
        if (potion && !slow && !DOSE.test(m.text)) continue;
        left = Math.max(left, m.tick + (slow ? SLOW_EAT_DELAY_TICKS : EAT_DELAY_TICKS) - s.tick);
    }
    return left;
}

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
 * Eats (or drinks) `food` and waits up to `waitTicks` until one is used up; `hpGained` may be 0 at full HP. An eat
 * the server would drop is not sent: it waits out what is left of the eat delay first (eatDelayLeft), then takes the
 * food from where the pack shows it. The wait also ends, as a timeout, once `giveUp` holds.
 * Healing items that are drunk (beer, wine) publish Drink rather than Eat; both are accepted.
 */
export function* eat(
    ctx: ActionContext,
    food: InventoryItem,
    waitTicks = EAT_WAIT_TICKS,
    giveUp: (s: BotWorldState) => boolean = () => false,
): Op<EatResult> {
    const delay = eatDelayLeft(ctx.state(), POTION.test(food.name));
    if (delay > 0) {
        yield* ticks(delay);
        const held = ctx.state().inventory.filter(i => i.id === food.id);
        const now = held.find(i => i.slot === food.slot) ?? held[0];
        if (!now) return { ok: false, reason: 'send-failed', message: `no ${food.name} left` };
        food = now;
    }
    const before = ctx.state();
    const hpBefore = hpOf(before);
    const held = countItemId(before, food.id);
    const sent = yield* sendEat(food);
    if (!sent.ok) return sent;
    // Only the food being used up shows the eat landed: HP alone rises by itself (regeneration, a ring) and ended the
    // wait one tick early under fire, so the next eat went to a slot the eat had just emptied (a client_rejected).
    const used = (s: BotWorldState) => countItemId(s, food.id) < held;
    const w = yield* wait(`eat ${food.name}`, s => used(s) || giveUp(s), waitTicks);
    if (!used(w.state)) return { ok: false, reason: 'timeout', message: `Failed to eat ${food.name}` };
    return { ok: true, hpGained: hpOf(w.state) - hpBefore };
}
