// The client's combat flag, in server ticks. The client holds `combatCycle` for a fixed number of its own 20 ms
// cycles after a hit (lite protocol/entities.ts: 400, 8 s; the browser's Client.ts: 300), whatever the server's tick
// length: 20 ticks at 400 ms, 160 at 50 ms. On a fast server the flag would outlast a fight far longer than the real
// server's, and so would an NPC's `inCombat` and known health. Here they end COMBAT_FLAG_TICKS after the last hit the
// client recorded. Only ever clears, and only what nothing but the hit holds up, so nothing reads as free earlier than
// at 400 ms; at 400 ms, where the client's own window ends first, it changes nothing.
import type { BotWorldState } from '../../sdk/types';

/**
 * The client shows 4 hit splats at once, 70 cycles each (28 ticks at 50 ms, 14 at 100 ms), and records no hit while all
 * are up, though `combatCycle` is still refreshed: the last recorded hit can be 28 ticks old in a live fight. The rest
 * is margin for a client timer running slow.
 */
export const COMBAT_FLAG_TICKS = 32;

/** `state` with the flags a hit more than COMBAT_FLAG_TICKS old still holds up cleared; the same object if none. */
export function settleCombatFlags(state: BotWorldState): BotWorldState {
    // A hit tick the client never saw (null, -1) or one ahead of this state (another login's clock) says nothing.
    const old = (hit: number | null) => hit !== null && hit >= 0 && state.tick - hit > COMBAT_FLAG_TICKS;
    const c = state.player?.combat;
    // With a target the flag is left as it is. The client backs a facing with the same real-time window, so on a fast
    // server this one can still last 8 s: the safe side.
    const playerStale = !!c?.inCombat && c.targetType === 'none' && old(c.lastDamageTick);
    let npcStale = false;
    const nearbyNpcs = state.nearbyNpcs.map(n => {
        if (!old(n.lastCombatTick) || n.targetIndex !== -1 || (!n.inCombat && n.healthPercent === null)) return n;
        npcStale = true;
        return { ...n, inCombat: false, hp: null, maxHp: null, healthPercent: null };
    });
    if (!playerStale && !npcStale) return state;
    return {
        ...state,
        ...(playerStale && { player: { ...state.player!, combat: { ...c!, inCombat: false } } }),
        nearbyNpcs: npcStale ? nearbyNpcs : state.nearbyNpcs,
    };
}
