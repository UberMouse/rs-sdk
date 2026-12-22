// Not ported: sdk/actions.ts has no temple method.
// Repairing the Flamtaer temple in Mort'ton (minigames/game_mortton/scripts/flamtaer_temple.rs2). One click swings every
// 4 ticks by itself until a dialog (a level-up), another click or an empty resource pool ends it. A click while the swing
// timer runs keeps the timer, so moving on to the next piece within 4 ticks costs no swing.
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import { type Op, wait } from '../core/op';
import { chebyshev } from '../lib/connectors';
import { findSkill } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { interactLoc } from './interact';
import { CANT_REACH, dialogSince, messageCursor, messageSince } from './messages';

const PIECE = /^(broken|temple) wall$/i;
/** What an unfinished piece offers; a finished one offers Reinforce, which pays the same. */
const REPAIR = /^repair$/i;
export const WORK = /^(repair|reinforce)$/i;
/** Swings that give nothing before the piece is clicked again: one in four to ten misses, so four in a row is no luck. */
export const REPAIR_QUIET_TICKS = 16;
/** The level-up box shows within this many ticks of the XP. */
const LEVEL_BOX_TICKS = 3;
/** The longest one call works, so that the caller's step ends well inside its budget. */
export const REPAIR_SPELL_TICKS = 200;

/** mortton_temple_not_enough_resources: the pool is under 100 units and the pack holds no whole set. */
const POOL_EMPTY = /increase your material resource|resources needed/i;
/** The refusals of `[oploc1,_category_226]`. */
const REFUSED = /not sure how you would go about|need a crafting skill level|need a hammer/i;

const offers = (l: NearbyLoc, option: RegExp) => l.optionsWithIndex.some(o => option.test(o.text));
const samePiece = (a: { x: number; z: number }, b: { x: number; z: number }) => a.x === b.x && a.z === b.z;

/**
 * The piece to work: the one under way while it is unfinished, else the nearest unfinished one, else (all finished) the
 * one under way or the nearest. The altar only appears once all are finished.
 */
export function pickPiece(s: BotWorldState, current: { x: number; z: number } | null): NearbyLoc | null {
    const p = s.player;
    if (!p) return null;
    const from = { x: p.worldX, z: p.worldZ };
    const pieces = s.nearbyLocs
        .filter(l => PIECE.test(l.name) && l.reachable !== false && offers(l, WORK))
        .sort((a, b) => chebyshev(from, a) - chebyshev(from, b));
    const open = pieces.filter(l => offers(l, REPAIR));
    const best = open.length > 0 ? open : pieces;
    return best.find(l => current && samePiece(l, current)) ?? best[0] ?? null;
}

const xpOf = (s: BotWorldState) => findSkill(s, 'Crafting')?.experience ?? 0;
const levelOf = (s: BotWorldState) => findSkill(s, 'Crafting')?.baseLevel ?? 0;

export type RepairResult =
    | { ok: true; ended: 'piece' | 'interrupted' | 'spell'; xpGained: number }
    | Failure<'pool-empty' | 'refused' | 'cant-reach' | 'send-failed' | 'quiet'>;

/** Clicks `piece` and lets the bot swing until the piece is finished, a level-up stops it, it goes quiet or `maxTicks` pass. */
export function* repair(ctx: ActionContext, piece: NearbyLoc, maxTicks = REPAIR_SPELL_TICKS): Op<RepairResult> {
    const before = ctx.state();
    const cursor = messageCursor(before);
    const start = xpOf(before);
    const sent = yield* interactLoc(piece, WORK);
    if (!sent.ok) return { ok: false, reason: 'send-failed', message: sent.message };

    const said = (s: BotWorldState, re: RegExp) => messageSince(s, cursor, re) ?? dialogSince(s, cursor, re);
    const unfinished = offers(piece, REPAIR);
    let xp = start;
    const level = levelOf(before);
    let gainTick = before.tick;
    while (ctx.state().tick - before.tick < maxTicks) {
        const w = yield* wait('a swing', s => xpOf(s) > xp || !!said(s, POOL_EMPTY) || !!said(s, REFUSED), 1);
        const s = w.state;
        if (xpOf(s) > xp) {
            xp = xpOf(s);
            gainTick = s.tick;
        }
        const gained = xp - start;
        if (said(s, POOL_EMPTY)) return { ok: false, reason: 'pool-empty', message: 'the resource pool is empty' };
        const refused = said(s, REFUSED);
        if (refused) return { ok: false, reason: 'refused', message: refused };
        if (messageSince(s, cursor, CANT_REACH))
            return { ok: false, reason: 'cant-reach', message: `cannot reach the ${piece.name}` };
        // The level-up box ends the swinging, and it opens after the XP: a click sent before it is stopped by it, one sent
        // under it closes it and swings on.
        if (levelOf(s) > level || (s.dialog.isOpen && s.tick - before.tick > LEVEL_BOX_TICKS)) {
            yield* wait('the level-up box', x => x.dialog.isOpen, LEVEL_BOX_TICKS);
            return { ok: true, ended: 'interrupted', xpGained: gained };
        }
        // Finished, or broken by a shade; and a finished piece is left for any unfinished one.
        const now = s.nearbyLocs.find(l => PIECE.test(l.name) && samePiece(l, piece));
        const moveOn = unfinished
            ? now && !offers(now, REPAIR)
            : pickPiece(s, piece)?.optionsWithIndex.some(o => REPAIR.test(o.text));
        if (moveOn) return { ok: true, ended: 'piece', xpGained: gained };
        if (s.tick - gainTick >= REPAIR_QUIET_TICKS)
            return { ok: false, reason: 'quiet', message: `no swing paid in ${REPAIR_QUIET_TICKS} ticks` };
    }
    return { ok: true, ended: 'spell', xpGained: xp - start };
}
