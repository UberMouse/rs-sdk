// Ported from sdk/actions.ts pickupItem @ 4c2069cc0
//
// Also casts Telekinetic Grab on the item instead of taking it (`telegrab`), for an item whose take is punished (the
// Wine of zamorak at the Chaos Temple): the same wait, plus the server's refusal to cast.
import type { BotWorldState, GroundItem } from '../../sdk/types';
import { type Op, wait } from '../core/op';
import { takeRefusal } from '../lib/ground-owner';
import { countItemId, TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { cantReach, messageCursor, NO_SPACE, refusalSince } from './messages';
import { trySend } from './send';

/** bot.pickupItem's 10s wait for the item gained, gone or refused, in ticks. */
export const PICKUP_WAIT_TICKS = Math.ceil(10_000 / TICK_MS);
/** bot.pickupItem's 1.5s grace for the inventory add after the item leaves the ground, in ticks. */
export const PICKUP_GRACE_TICKS = Math.ceil(1500 / TICK_MS);

const NO_CAST = /do not have enough|don't have enough|magic level is not high enough/i;
/** The spell's component id (server/content/pack/interface.pack `magic:telekinetic_grab`). */
export const TELEKINETIC_GRAB = 1168;

export type PickupResult =
    | { ok: true }
    | Failure<'cant-reach' | 'inventory-full' | 'taken-by-other' | 'send-failed' | 'timeout' | 'refused' | 'not-ours'>;

/**
 * Picks up `item` and waits until one more of it is held. The ground item also vanishes when another
 * player takes it, so vanishing only ends the wait: success needs the item gained (by id, counted
 * before the send, so a static spawn already in reach can't count as gained). `not-ours`: it is, or may be, another
 * player's, and nothing was sent (lib/ground-owner.ts).
 */
export function* pickup(ctx: ActionContext, item: GroundItem, telegrab = false): Op<PickupResult> {
    const before = ctx.state();
    const others = takeRefusal(before, item);
    if (others) return { ok: false, reason: 'not-ours', message: others };
    const onGround = (s: BotWorldState) =>
        s.groundItems.some(g => g.x === item.x && g.z === item.z && g.id === item.id);
    if (!onGround(before)) return { ok: false, reason: 'taken-by-other', message: `${item.name} is no longer there` };
    const cursor = messageCursor(before);
    const held = countItemId(before, item.id);
    const gained = (s: BotWorldState) => countItemId(s, item.id) > held;
    const refusal = (s: BotWorldState) =>
        refusalSince(s, cursor, [
            { ...cantReach(item.name), message: `Cannot reach ${item.name} - path blocked` },
            { reason: 'inventory-full', pattern: NO_SPACE, message: 'Inventory is full' },
            { reason: 'refused', pattern: NO_CAST },
        ]);

    const target = { x: item.x, z: item.z, itemId: item.id };
    const sent = yield* trySend(
        telegrab
            ? {
                  type: 'spellOnGroundItem',
                  ...target,
                  spellComponent: TELEKINETIC_GRAB,
                  reason: `telegrab ${item.name}`,
              }
            : { type: 'pickupItem', ...target, reason: `take ${item.name}` },
    );
    if (!sent.ok) return sent;
    const w = yield* wait(`take ${item.name}`, s => !!refusal(s) || gained(s) || !onGround(s), PICKUP_WAIT_TICKS);
    const refused = refusal(w.state);
    if (refused) return refused;
    if (gained(w.state)) return { ok: true };
    if (w.kind === 'timeout') return { ok: false, reason: 'timeout', message: 'Timed out waiting for pickup' };
    // The ground removal can publish a tick before the inventory add lands.
    const grace = yield* wait(`${item.name} in the inventory`, gained, PICKUP_GRACE_TICKS);
    if (grace.kind === 'met') return { ok: true };
    return { ok: false, reason: 'taken-by-other', message: `${item.name} was taken by someone else` };
}
