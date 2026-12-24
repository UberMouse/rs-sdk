// Ported from sdk/actions.ts useItemOnLoc @ 3b2be2bc2
// Waits for its own effect (one fewer empty container, or the game's refusal) rather than useItemOnLoc's
// any-evidence wait: the fill animation starts a tick or two before the container swaps, and an early return
// sent the next fill while the player was busy. Does not walk first; the client's pathing handles a nearby source.
import type { InventoryItem, NearbyLoc } from '../../sdk/types';
import { type Op, ticks, wait } from '../core/op';
import { delayTicks } from '../lib/state-lag';
import { countItemId, TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { cantReach, messageCursor, NOTHING, refusalSince } from './messages';
import { trySend } from './send';
import { useOnLocAction } from './use';

/** useItemOnLoc's 10s wait, in ticks. */
export const FILL_WAIT_TICKS = Math.ceil(10_000 / TICK_MS);

/** water_sources.rs2 swaps the container, then p_delay(0): a fill sent inside it is dropped. */
const FILL_DELAY = 0;

type FillResult = { ok: true } | Failure<'cant-reach' | 'nothing-happened' | 'send-failed' | 'timeout'>;

/** Uses the empty container `item` on the water source `source` and waits until one fewer of its kind is held. */
export function* fillContainer(ctx: ActionContext, item: InventoryItem, source: NearbyLoc): Op<FillResult> {
    const before = ctx.state();
    const held = (s: typeof before) => countItemId(s, item.id);
    const had = held(before);
    const cursor = messageCursor(before);
    const refusal = (s: typeof before) =>
        refusalSince(s, cursor, [cantReach(source.name), { reason: 'nothing-happened', pattern: NOTHING }]);
    const sent = yield* trySend(useOnLocAction(item, source));
    if (!sent.ok) return sent;
    const w = yield* wait(`fill ${item.name}`, s => held(s) < had || !!refusal(s), FILL_WAIT_TICKS);
    if (held(w.state) < had) {
        // Zero on a late state; `ticks(0)` would still run the run's stop checks once more.
        const hold = delayTicks(w.state, FILL_DELAY);
        if (hold > 0) yield* ticks(hold);
        return { ok: true };
    }
    return (
        refusal(w.state) ?? {
            ok: false,
            reason: 'timeout',
            message: `Timeout filling ${item.name} at ${source.name}`,
        }
    );
}
