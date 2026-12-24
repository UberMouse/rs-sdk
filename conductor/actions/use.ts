// Ported from sdk/actions.ts useItemOnLoc @ 4c2069cc0
// useItemOnItem has no upstream bot.* method (only sdk.sendUseItemOnItem) and waits for the same evidence
// useItemOnLoc does. useItemOnNpc is ported from sdk/actions.ts useItemOnNpc @ 4c2069cc0 the same way.
import type { BotAction, BotWorldState, InventoryItem, NearbyLoc, NearbyNpc } from '../../sdk/types';
import { type Op, send, wait } from '../core/op';
import { combatExplains } from '../lib/combat-anims';
import { TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { movementWatch } from './movement';
import { CANT_REACH, cantReach, messageCursor, messageSince, NOTHING, refusalSince } from './messages';
import { trySend } from './send';

/** `used`'s `walks` for a use that moves the player nowhere. */
const NEVER_WALKS = false;

/** bot.useItemOnLoc's default 10s wait for evidence of the use, in ticks. */
export const USE_WAIT_TICKS = Math.ceil(10_000 / TICK_MS);

type UseResult = { ok: true } | Failure<'cant-reach' | 'nothing-happened' | 'refused' | 'send-failed' | 'timeout'>;

/** The pack's contents as one comparable string. */
export const inventorySignature = (s: BotWorldState) => s.inventory.map(i => `${i.slot}:${i.id}:${i.count}`).join(',');

/**
 * Sends `action` (`item` used on `on`) and waits for evidence that the game acted on it: the inventory
 * changed, a dialog or modal opened, the player started an animation (one already playing at the send,
 * from an earlier action, does not count, nor does one the fight plays, `combatExplains`; with `effect` no animation counts, since a fighting player's swings are
 * animations too, and a game message matching `effect` does instead), the game moved the player (a teleporting use: Glarial's pebble on her tombstone), or a refusal message arrived.
 * Some uses (a flour bin) only swap an item, so the inventory change counts on its own. `walks` is false when
 * the use never walks the player (an item on an item), so any change of tile is the game's move. With `refusals` a use the
 * server discarded (the player still delayed by the use before) ends at once as `refused`, for the caller to send again.
 */
function* used(
    ctx: ActionContext,
    item: InventoryItem,
    on: string,
    action: BotAction,
    walks = true,
    effect?: RegExp,
    refusals = false,
    waitTicks = USE_WAIT_TICKS,
): Op<UseResult> {
    const label = `use ${item.name} on ${on}`;
    const before = ctx.state();
    const cursor = messageCursor(before);
    const inventory = inventorySignature(before);
    const sent = yield* trySend(action);
    if (!sent.ok) return sent;
    const moved = movementWatch(before, !walks);
    const refusal = (s: BotWorldState) =>
        refusalSince(s, cursor, [cantReach(on), { reason: 'nothing-happened', pattern: NOTHING }]);
    const discarded = (s: BotWorldState) =>
        refusals && (s.opFeedback?.opRejectedCount ?? 0) > (before.opFeedback?.opRejectedCount ?? 0);
    const w = yield* wait(
        label,
        s =>
            !!refusal(s) ||
            (s.dialog.isOpen && !before.dialog.isOpen) ||
            (s.interface.isOpen && !before.interface.isOpen) ||
            (effect
                ? !!messageSince(s, cursor, effect)
                : !!s.player &&
                  s.player.animId !== -1 &&
                  s.player.animId !== before.player?.animId &&
                  !combatExplains(s)) ||
            inventorySignature(s) !== inventory ||
            moved(s) !== null ||
            discarded(s),
        waitTicks,
    );
    const no = refusal(w.state);
    if (no) return no;
    if (discarded(w.state) && inventorySignature(w.state) === inventory && !w.state.dialog.isOpen)
        return { ok: false, reason: 'refused', message: `the server discarded the use of ${item.name} on ${on}` };
    if (w.kind === 'timeout') return { ok: false, reason: 'timeout', message: `Timeout using ${item.name} on ${on}` };
    return { ok: true };
}

/** Ticks an item used on an item may show nothing before it is sent again, and how often. */
const COMBINE_STILL_TICKS = 4;
const COMBINE_RESENDS = 2;

/**
 * Uses inventory `item` on inventory `target` (feathers on arrow shafts, a knife on logs). The server says nothing when
 * it drops one that arrives while a script still holds the player (the chop that gave the branch), so one with no
 * effect after COMBINE_STILL_TICKS is sent again, COMBINE_RESENDS times.
 */
export function* useItemOnItem(ctx: ActionContext, item: InventoryItem, target: InventoryItem): Op<UseResult> {
    for (let i = 0; i < COMBINE_RESENDS; i++) {
        const r = yield* combine(ctx, item, target, COMBINE_STILL_TICKS);
        if (r.ok || r.reason !== 'timeout') return r;
    }
    return yield* combine(ctx, item, target, USE_WAIT_TICKS - COMBINE_RESENDS * COMBINE_STILL_TICKS);
}

function* combine(ctx: ActionContext, item: InventoryItem, target: InventoryItem, waitTicks: number): Op<UseResult> {
    return yield* used(ctx, item, target.name, useOnItemAction(item, target), NEVER_WALKS, undefined, false, waitTicks);
}

/** The send for inventory `item` used on inventory `target`. */
export const useOnItemAction = (item: InventoryItem, target: InventoryItem): BotAction => ({
    type: 'useItemOnItem',
    sourceSlot: item.slot,
    targetSlot: target.slot,
    reason: `use ${item.name} on ${target.name}`,
});

/** The send for inventory `item` used on `loc`. */
export const useOnLocAction = (item: InventoryItem, loc: Pick<NearbyLoc, 'name' | 'id' | 'x' | 'z'>): BotAction => ({
    type: 'useItemOnLoc',
    itemSlot: item.slot,
    x: loc.x,
    z: loc.z,
    locId: loc.id,
    reason: `use ${item.name} on ${loc.name}`,
});

/** Uses inventory `item` on `loc` (a bucket on a fountain, ore on a furnace); `refusals` as in `used`. */
export function* useItemOnLoc(
    ctx: ActionContext,
    item: InventoryItem,
    loc: NearbyLoc,
    { refusals = false }: { refusals?: boolean } = {},
): Op<UseResult> {
    return yield* used(ctx, item, loc.name, useOnLocAction(item, loc), true, undefined, refusals);
}

/** Ticks in a row with no item converted before `useEachOnLoc` gives up: longer than one cook. */
export const USE_EACH_STALL_TICKS = 8;

type UseEachResult = { ok: true } | Failure<'cant-reach' | 'timeout'>;

/**
 * Not ported: no upstream method; closest is useItemOnLoc.
 *
 * Uses every held item of `id` on `loc` (seaweed on a range, sand on a furnace), a send a tick and no wait for each
 * one's effect: the server takes one a tick where the script has no delay and ignores what arrives during a delay, so
 * waiting for each would add the state's lag to every item. Each tick names the slot sent longest ago. Ok once none is
 * held; `timeout` after USE_EACH_STALL_TICKS with the count unchanged.
 */
export function* useEachOnLoc(ctx: ActionContext, id: number, loc: NearbyLoc): Op<UseEachResult> {
    const sent = new Map<number, number>();
    const cursor = messageCursor(ctx.state());
    let left = Number.POSITIVE_INFINITY;
    let progressed = ctx.state().tick;
    for (;;) {
        const s = ctx.state();
        const items = s.inventory.filter(i => i.id === id);
        const first = items[0];
        if (!first) return { ok: true };
        if (items.length < left) {
            left = items.length;
            progressed = s.tick;
        }
        const refused = messageSince(s, cursor, CANT_REACH);
        if (refused) return { ok: false, reason: 'cant-reach', message: refused };
        if (s.tick - progressed >= USE_EACH_STALL_TICKS)
            return { ok: false, reason: 'timeout', message: `use ${first.name} on ${loc.name}: ${left} left unused` };
        const item = items.reduce((a, b) => ((sent.get(b.slot) ?? -1) < (sent.get(a.slot) ?? -1) ? b : a));
        sent.set(item.slot, s.tick);
        yield* send(useOnLocAction(item, loc));
        yield* wait(`use ${item.name} on ${loc.name}`, () => false, 1);
    }
}

/** The send for inventory `item` used on `npc` (an empty bucket on a cow). */
export const useOnNpcAction = (item: InventoryItem, npc: NearbyNpc): BotAction => ({
    type: 'useItemOnNpc',
    itemSlot: item.slot,
    npcIndex: npc.index,
    reason: `use ${item.name} on ${npc.name}`,
});

/**
 * Uses inventory `item` on `npc` (a rock hammer on a gargoyle, a bag of salt on a rockslug). It waits for the same
 * evidence as the loc use, except that with `effect` (the use's own game message) an animation is no evidence: in
 * combat an ordinary attack swing is one, and a rock hammer is not consumed.
 */
export function* useItemOnNpc(ctx: ActionContext, item: InventoryItem, npc: NearbyNpc, effect?: RegExp): Op<UseResult> {
    return yield* used(ctx, item, npc.name, useOnNpcAction(item, npc), true, effect);
}
