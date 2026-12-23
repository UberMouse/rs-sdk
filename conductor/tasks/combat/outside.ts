// An attacker that can only be hit from outside the area (`targetRange: "area"`): a Thrower Troll that follows the bot stands
// off and throws, and single-way combat refuses every other target while it does. The bot goes out for it and stays out until
// it is dead or lets go: the pick and the walk back both read this, so the bot never swings between the two.
import type { BotWorldState, NearbyNpc } from '../../../sdk/types';
import { inArea } from '../../lib/area';
import { facingPlayer } from '../../lib/interrupts';
import { totalXp } from '../../lib/util';
import type { CombatParams, Ctx } from './params';
import { fightable, fighting, nearWilderness, npcDead, othersFight } from './targets';

/** Ticks out there with no XP after which such attackers are left alone, for as long again. */
export const OUTSIDE_STALL_TICKS = 100;

export interface Outside {
    /** The attacker gone for last. */
    index: number;
    /** Total XP at the last look and the tick it was first seen: one clock for them all, so two taking turns do not restart it. */
    xp: number;
    tick: number;
    /** Times the bot set out for one with no XP in between. */
    trips: number;
}

/** `wilderness` keeps its fight inside the area, whatever hits the bot from outside. */
const applies = (p: CombatParams) => p.targetRange === 'area' && !p.wilderness;

const idleTicks = (o: Outside, s: BotWorldState) => (totalXp(s) === o.xp ? s.tick - o.tick : 0);

/** The last trips out gained nothing: such attackers are not gone for now. */
const givenUp = (o: Outside | null, s: BotWorldState) =>
    !!o && idleTicks(o, s) > OUTSIDE_STALL_TICKS && idleTicks(o, s) <= 2 * OUTSIDE_STALL_TICKS;

/** The state as the pick sees it: without the attackers outside the area while they are given up. */
export function withoutGivenUp(ctx: Ctx, s: BotWorldState): BotWorldState {
    if (!applies(ctx.params) || !givenUp(ctx.memory.outside, s)) return s;
    const facing = new Set(facingPlayer(s));
    return { ...s, nearbyNpcs: s.nearbyNpcs.filter(n => !facing.has(n) || inArea(ctx.params.area, n)) };
}

/**
 * The attacker outside the area the bot is out for: it lives, is the bot's own fight and may be fought. While there is one the
 * bot does not walk back. A bow or spell often hits it from inside, where a safespot may be: those go out to stay only on the
 * second trip that gained nothing.
 */
export function heldOutside(ctx: Ctx, s: BotWorldState, needsReach: boolean): NearbyNpc | undefined {
    const o = ctx.memory.outside;
    const p = ctx.params;
    if (!o || !applies(p) || idleTicks(o, s) > OUTSIDE_STALL_TICKS || (!needsReach && o.trips < 2)) return undefined;
    const npc = s.nearbyNpcs.find(n => n.index === o.index);
    if (!npc || npcDead(npc) || othersFight(s, npc) || !fightable(s, p, npc) || nearWilderness(s, npc))
        return undefined;
    const c = s.player?.combat;
    const ours = facingPlayer(s).includes(npc) || (fighting(s) && c?.targetType === 'npc' && c.targetIndex === o.index);
    return ours ? npc : undefined;
}

/** The bot goes for `target`, which stands outside the area; `home`: it stands in its area. Only a trip that starts there counts: on its way in the bot walks on. */
export function noteOutside(ctx: Ctx, s: BotWorldState, target: NearbyNpc, home: boolean) {
    const o = ctx.memory.outside;
    if (!applies(ctx.params) || !facingPlayer(s).includes(target)) return;
    const running = !!o && idleTicks(o, s) <= OUTSIDE_STALL_TICKS;
    if (!home && !running) return;
    const same = running && totalXp(s) === o.xp;
    ctx.memory.outside = {
        index: target.index,
        xp: totalXp(s),
        tick: same ? o.tick : s.tick,
        trips: (same || (running && !home) ? o.trips : 0) + (home ? 1 : 0),
    };
}

/** XP out there starts the clock again. */
export function lookOutside(ctx: Ctx, s: BotWorldState) {
    const o = ctx.memory.outside;
    if (o && totalXp(s) !== o.xp) ctx.memory.outside = { ...o, xp: totalXp(s), tick: s.tick };
}
