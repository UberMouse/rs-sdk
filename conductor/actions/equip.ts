// Ported from sdk/actions.ts equipItem @ 4c2069cc0
import type { BotAction, InventoryItem } from '../../sdk/types';
import { type Op, send, wait } from '../core/op';
import { EQUIP_OPTION } from '../lib/items';
import { TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';

/** bot.equipItem's 5s wait for the item to leave its slot or show as worn, in ticks. */
export const EQUIP_WAIT_TICKS = Math.ceil(5000 / TICK_MS);

export type EquipResult = { ok: true } | Failure<'no-option' | 'send-failed' | 'timeout'>;

/** The click that wields or wears `item`; undefined when it has no option for that. */
export function equipAction(item: InventoryItem): BotAction | undefined {
    const option = item.optionsWithIndex.find(o => EQUIP_OPTION.test(o.text));
    return (
        option && {
            type: 'useInventoryItem',
            slot: item.slot,
            optionIndex: option.opIndex,
            reason: `${option.text} ${item.name}`,
        }
    );
}

/**
 * Wields or wears `item` and waits until it leaves its inventory slot or shows as worn. A copy that is
 * already worn is no evidence, so then only the slot counts. A refusal (too low a level) is a timeout.
 */
export function* equip(ctx: ActionContext, item: InventoryItem): Op<EquipResult> {
    const action = equipAction(item);
    if (!action)
        return {
            ok: false,
            reason: 'no-option',
            message: `No equip option on ${item.name}: it cannot be worn (an unstrung bow shares its name with the strung one)`,
        };
    const wornBefore = ctx.state().equipment.some(e => e.id === item.id);
    const sent = yield* send(action);
    if (!sent.success) return { ok: false, reason: 'send-failed', message: sent.message };
    const w = yield* wait(
        `equip ${item.name}`,
        s =>
            !s.inventory.some(i => i.slot === item.slot && i.id === item.id) ||
            (!wornBefore && s.equipment.some(e => e.id === item.id)),
        EQUIP_WAIT_TICKS,
    );
    if (w.kind === 'timeout') return { ok: false, reason: 'timeout', message: `Failed to equip ${item.name}` };
    return { ok: true };
}
