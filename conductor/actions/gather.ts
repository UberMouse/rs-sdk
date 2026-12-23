// The shared body of chop, mine and pick: send an option on a loc, then wait until the item is gained or
// the loc is gone. Each caller keeps its own option, wait label, wait length, reasons and messages.
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import { type Op, wait } from '../core/op';
import { countItems, INVENTORY_SLOTS } from '../lib/util';
import type { ActionContext } from './context';
import { type InteractResult, interactLoc } from './interact';

/** High Level Alchemy and Superheat Item: one cast on the way may still show after the click. */
const CAST_ANIMS = [713, 725];

export interface GatherOptions {
    option: RegExp;
    label: string;
    /** How long to wait for the item or the loc gone. */
    ticks: number;
    /**
     * Count a gain from the lowest count seen since the start rather than from the count at the start,
     * so items still leaving the inventory (a drop sent just before) don't hide the gain.
     */
    lowWatermark?: boolean;
    /**
     * End as `full` once the pack, with room since the start, fills with none of the item: a gem took the last slot, and
     * the server gathers no more.
     */
    untilFull?: boolean;
    /**
     * End as `lost` once the player has stood still this many ticks since the click with no animation begun: the server
     * discarded the click (it does while a spell's hold lasts).
     */
    startTicks?: number;
}

/** `gained` wins over the others: an item that lands as the loc goes, or takes the last slot, is a gain. */
export type GatherOutcome = 'gained' | 'timeout' | 'gone' | 'full' | 'lost';

/**
 * Sends `opts.option` on `loc` and waits until more `item` is held or the loc (same tile and id) is gone.
 * A failed send is returned as is.
 */
export function* gather(
    ctx: ActionContext,
    loc: NearbyLoc,
    item: RegExp,
    opts: GatherOptions,
): Op<Exclude<InteractResult, { ok: true }> | { ok: true; outcome: GatherOutcome }> {
    let low = countItems(ctx.state(), item);
    const sent = yield* interactLoc(loc, opts.option);
    if (!sent.ok) return sent;
    // With lowWatermark it also lowers the mark; safe to call repeatedly on the same state.
    const gained = (s: BotWorldState) => {
        const held = countItems(s, item);
        if (opts.lowWatermark) low = Math.min(low, held);
        return held > low;
    };
    const gone = (s: BotWorldState) => !s.nearbyLocs.some(l => l.x === loc.x && l.z === loc.z && l.id === loc.id);
    // a drop sent just before leaves the pack full at first: only one that fills after having room counts
    let hadRoom = false;
    const filled = (s: BotWorldState) => {
        const full = s.inventory.length >= INVENTORY_SLOTS;
        hadRoom ||= !full;
        return opts.untilFull === true && full && hadRoom;
    };
    filled(ctx.state());
    let begun = false;
    let still = { tick: ctx.state().tick, x: ctx.state().player?.worldX, z: ctx.state().player?.worldZ };
    const lost = (s: BotWorldState) => {
        const p = s.player;
        if (opts.startTicks === undefined || !p) return false;
        begun ||= p.animId > 0 && !CAST_ANIMS.includes(p.animId);
        if (p.worldX !== still.x || p.worldZ !== still.z) still = { tick: s.tick, x: p.worldX, z: p.worldZ };
        return !begun && s.tick - still.tick >= opts.startTicks;
    };
    const waited = yield* wait(opts.label, s => gained(s) || gone(s) || filled(s) || lost(s), opts.ticks);
    if (gained(waited.state)) return { ok: true, outcome: 'gained' };
    if (waited.kind === 'timeout') return { ok: true, outcome: 'timeout' };
    if (gone(waited.state)) return { ok: true, outcome: 'gone' };
    return { ok: true, outcome: filled(waited.state) ? 'full' : 'lost' };
}
