// Ported from sdk/actions.ts dropItem @ 4c2069cc0
import { validateActionQuantity } from '../../sdk/action-quantity';
import type { BotWorldState, InventoryItem } from '../../sdk/types';
import { type Op, PACKETS_A_TICK, send, sendAll, wait } from '../core/op';
import { INVENTORY_SLOTS, TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';

/** bot.dropItem's 5s wait, in ticks: how long the whole op goes with no slot leaving before it gives up. */
export const DROP_WAIT_TICKS = Math.ceil(5000 / TICK_MS);
/** Drops sent a tick: more than the server reads would only queue them in front of whatever is sent next. */
export const DROPS_PER_TICK = PACKETS_A_TICK;
/** Ticks a sent drop may go unobserved before its slot is sent again: above the two ticks a drop can take to show. */
export const DROP_RESEND_TICKS = 4;

type DropResult =
    | { ok: true; slotsDropped: number; dialogOpened?: true }
    | (Failure<'invalid-amount' | 'no-item' | 'send-failed' | 'timeout' | 'too-few'> & { slotsDropped: number });

/**
 * Drops `amount` inventory slots (a stack is one slot) of the first item matching `item` (a name's pattern, or an obj id), DROPS_PER_TICK
 * together a tick without waiting for them, then confirms from the inventory and resends only the slots still holding
 * it (upstream drops one and waits for it). The item id is pinned at the start, so the
 * pattern can't drift onto another item it also matches, and a slot is sent only while it holds that id.
 * `'all'` drops every slot of it, including ones that fill while it runs.
 *
 * Some drops act on the item instead of (or before) dropping it: Bat bones dropped on the magic symbol
 * summon Thrantax and stay in the pack. With `untilDialog` drops go one at a time and never twice, a dialog
 * the drop opens also ends the wait, and the op returns `ok` with `dialogOpened` (the item may still be
 * held) and drops no more.
 */
export function* drop(
    ctx: ActionContext,
    item: RegExp | number,
    amount: number | 'all' = 'all',
    opts: { untilDialog?: boolean } = {},
): Op<DropResult> {
    let wanted = Number.POSITIVE_INFINITY;
    if (amount !== 'all') {
        const valid = validateActionQuantity(amount, { max: INVENTORY_SLOTS });
        if (!valid.valid) return { ok: false, reason: 'invalid-amount', slotsDropped: 0, message: valid.message };
        wanted = valid.amount;
    }
    const start = ctx.state();
    const first = start.inventory.find(i => (typeof item === 'number' ? i.id === item : item.test(i.name)));
    if (!first)
        return { ok: false, reason: 'no-item', slotsDropped: 0, message: `Item not found in inventory: ${item}` };
    const perTick = opts.untilDialog ? 1 : DROPS_PER_TICK;
    const held = (s: BotWorldState) => s.inventory.filter((i: InventoryItem) => i.id === first.id);
    const holds = (s: BotWorldState, slot: number) => held(s).some(i => i.slot === slot);

    let slotsDropped = 0;
    /** Slots being dropped that still hold the item, each with the tick its drop was last sent on. */
    const pending = new Map<number, number | null>();
    let progressAt = start.tick;
    let s = start;
    for (;;) {
        for (const slot of pending.keys()) {
            if (holds(s, slot)) continue;
            pending.delete(slot);
            slotsDropped++;
            progressAt = s.tick;
        }
        for (const i of held(s))
            if (!pending.has(i.slot) && slotsDropped + pending.size < wanted) pending.set(i.slot, null);
        if (pending.size === 0) break;
        if (s.tick - progressAt >= DROP_WAIT_TICKS) {
            const [slot] = pending.keys();
            return {
                ok: false,
                reason: 'timeout',
                slotsDropped,
                message: `Drop of ${first.name} (slot ${slot}) was not observed`,
            };
        }
        const sentAt = s.tick;
        const due = [...pending]
            .filter(([, at]) => at === null || (!opts.untilDialog && sentAt - at >= DROP_RESEND_TICKS))
            .slice(0, perTick);
        // Checked at once before the batch: a slot that emptied (or refilled with something else) is not sent.
        const batch = due.map(([slot]) => slot).filter(slot => holds(ctx.state(), slot));
        if (batch.length > 0) {
            const results = yield* sendAll(
                batch.map(slot => ({ type: 'dropItem', slot, reason: `drop ${first.name}` })),
            );
            const refused = results.find(r => !r.success);
            if (refused) return { ok: false, reason: 'send-failed', slotsDropped, message: refused.message };
            for (const slot of batch) pending.set(slot, sentAt);
        }
        const inFlight = [...pending].filter((entry): entry is [number, number] => entry[1] !== null);
        const waitingOn = inFlight.map(([slot]) => slot);
        const resendIn = DROP_RESEND_TICKS - (s.tick - Math.min(...inFlight.map(([, at]) => at)));
        const left = DROP_WAIT_TICKS - (s.tick - progressAt);
        const before = s;
        // With slots still unsent the next batch goes on the next tick, seen or not: a drop can take two ticks
        // from its send to show, and waiting for that would halve the rate. untilDialog
        // never resends, so it waits out what is left of the whole budget.
        const unsent = !opts.untilDialog && waitingOn.length < pending.size;
        const w = yield* wait(
            `drop ${first.name}`,
            st =>
                unsent
                    ? st.tick > sentAt
                    : waitingOn.some(slot => !holds(st, slot)) ||
                      (!!opts.untilDialog && st.dialog.isOpen && !before.dialog.isOpen),
            opts.untilDialog ? left : Math.max(1, Math.min(unsent ? 1 : resendIn, left)),
        );
        s = w.state;
        if (opts.untilDialog && s.dialog.isOpen && !before.dialog.isOpen) {
            const gone = [...pending.keys()].filter(slot => !holds(s, slot)).length;
            return { ok: true, slotsDropped: slotsDropped + gone, dialogOpened: true };
        }
    }
    if (amount === 'all' || slotsDropped === wanted) return { ok: true, slotsDropped };
    return {
        ok: false,
        reason: 'too-few',
        slotsDropped,
        message: `Dropped ${first.name} x${slotsDropped} slot${slotsDropped === 1 ? '' : 's'} of ${wanted}`,
    };
}

/**
 * Most ore slots `dropOres` sends in one tick. The loc click that follows is two more user packets (move
 * and op), so these three leave it inside the engine's five a tick (DROPS_PER_TICK); a fourth would push it
 * into the next tick.
 */
export const DROP_ORES_PER_TICK = 3;

// Not ported: sdk/actions.ts has no multi-drop method; closest upstream is dropItem @ 4c2069cc0.
/**
 * Sends a drop for up to `max` inventory slots matching `item` and does not wait for them to leave.
 * A drop clears the bot's pending interaction
 * (OpHeldHandler `clearPendingAction`) but the packets of one tick run in order, so a drop sent in the
 * same tick before a loc click costs no swing: the caller sends its click after this. Returns how many
 * drops were sent; stops at the first refused send (the inventory still shows what is left).
 */
export function* dropOres(ctx: ActionContext, item: RegExp, max: number = DROP_ORES_PER_TICK): Op<number> {
    const slots = ctx
        .state()
        .inventory.filter(i => item.test(i.name))
        .slice(0, max);
    let sent = 0;
    for (const slot of slots) {
        const r = yield* send({ type: 'dropItem', slot: slot.slot, reason: `drop ${slot.name}` });
        if (!r.success) break;
        sent++;
    }
    return sent;
}
