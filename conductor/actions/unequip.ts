// Ported from sdk/actions.ts unequipItem @ 4c2069cc0
import type { BotWorldState, InventoryItem } from '../../sdk/types';
import { type Op, wait } from '../core/op';
import { INVENTORY_SLOTS, TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { messageCursor, messageSince, NO_SPACE } from './messages';
import { trySend } from './send';

/** bot.unequipItem's 5s wait for the item to leave the equipment, in ticks. */
export const UNEQUIP_WAIT_TICKS = Math.ceil(5000 / TICK_MS);
/**
 * The option that takes a worn item off: option 1 of the equipment tab, as upstream sends. The item's own
 * `optionsWithIndex` are the object's inventory options (Wield), so they cannot name it.
 */
export const UNEQUIP_OPTION_INDEX = 1;

export type UnequipResult = { ok: true } | Failure<'no-room' | 'send-failed' | 'timeout'>;

/** Takes `item` (as `state.equipment` lists it) off and waits until its equipment slot no longer holds it. */
export function* unequip(ctx: ActionContext, item: InventoryItem): Op<UnequipResult> {
    const before = ctx.state();
    const noRoom = {
        ok: false,
        reason: 'no-room',
        message: `No inventory room to take off ${item.name}`,
    } as const;
    if (before.inventory.length >= INVENTORY_SLOTS && !before.inventory.some(i => i.id === item.id)) return noRoom;
    const cursor = messageCursor(before);
    const sent = yield* trySend({
        type: 'useEquipmentItem',
        slot: item.slot,
        optionIndex: UNEQUIP_OPTION_INDEX,
        reason: `remove ${item.name}`,
    });
    if (!sent.ok) return sent;
    const stillWorn = (s: BotWorldState) => s.equipment.some(e => e.slot === item.slot && e.id === item.id);
    const w = yield* wait(
        `unequip ${item.name}`,
        s => !stillWorn(s) || !!messageSince(s, cursor, NO_SPACE),
        UNEQUIP_WAIT_TICKS,
    );
    if (!stillWorn(w.state)) return { ok: true };
    if (messageSince(w.state, cursor, NO_SPACE)) return noRoom;
    return { ok: false, reason: 'timeout', message: `Failed to take off ${item.name}` };
}
