// Independent of upstream's bot.mineRock: it is built on interactLoc (sdk/actions.ts), which wraps a walk and an
// animation wait that mining doesn't need.
// Takes the ore pattern from the caller, interacts by the loc's published Mine option, and leaves
// threats and dialogs (a level-up as the ore lands) to the guards.
import type { NearbyLoc } from '../../sdk/types';
import type { Op } from '../core/op';
import { TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { gather, type GatherOptions } from './gather';

/** How long to wait for ore or the rock vanishing (30 s). */
export const MINE_WAIT_TICKS = Math.ceil(30_000 / TICK_MS);
/** The option that mines a rock; a mined-out rock keeps it (plainrock1/2), so it never tells a live rock apart. */
export const MINE_OPTION = /^mine$/i;

export type MineResult =
    | { ok: true }
    | Failure<'rock-gone' | 'pack-full' | 'click-lost' | 'timeout' | 'send-failed' | 'no-option'>;

/**
 * Mines `rock` and waits until `ore` is gained or the rock is gone. Success needs ore gained: a rock
 * that changes with none gained was mined out by another player, and ore already carried doesn't count.
 * Ore the caller sent to be dropped just before (`dropOres`) may still be in the inventory when this
 * starts: ore gained is a count above the lowest one seen since, so the drop landing is not a gain.
 * `pack-full`: a gem took the last slot, so no ore can come. `click-lost`: with `startTicks`, no swing began.
 * `no-option` and `send-failed` mean nothing reached the game: no Mine option, or the client refused
 * the send (not logged in, rock out of the loaded scene). A level or pickaxe the rock needs is not
 * checked here (the game only says so in chat and nothing changes, so it ends as `timeout`): tasks
 * refuse that in preflight.
 */
export function* mine(
    ctx: ActionContext,
    rock: NearbyLoc,
    ore: RegExp,
    opts: Pick<GatherOptions, 'startTicks'> = {},
): Op<MineResult> {
    const got = yield* gather(ctx, rock, ore, {
        option: MINE_OPTION,
        label: `mine rock (${rock.x},${rock.z})`,
        ticks: MINE_WAIT_TICKS,
        lowWatermark: true,
        untilFull: true,
        ...opts,
    });
    if (!got.ok) return got;
    if (got.outcome === 'gained') return { ok: true };
    if (got.outcome === 'timeout')
        return { ok: false, reason: 'timeout', message: 'timed out waiting for ore from rock' };
    if (got.outcome === 'full')
        return { ok: false, reason: 'pack-full', message: 'the pack filled with something other than ore' };
    if (got.outcome === 'lost') return { ok: false, reason: 'click-lost', message: 'the click began no swing' };
    return {
        ok: false,
        reason: 'rock-gone',
        message: `rock at (${rock.x},${rock.z}) was mined out by someone else`,
    };
}
