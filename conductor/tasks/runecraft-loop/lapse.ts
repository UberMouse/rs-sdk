import type { BotWorldState, NearbyNpc } from '../../../sdk/types';
import { chebyshev } from '../../lib/util';

/** Ticks from a click until the bot moves on it, and ticks it then stands still before the click counts as lapsed. */
const CLICK_TICKS = 3;
const STILL_TICKS = 2;

export const posOf = (s: BotWorldState) => ({ x: s.player?.worldX ?? 0, z: s.player?.worldZ ?? 0 });

/**
 * The click on an NPC who walks about has lapsed: the bot has stood still for STILL_TICKS and is not beside him. A bot that
 * arrives where he was when clicked can stop there for good (Wizard Cromperty 2 of 11 trips measured, about 20 ticks each;
 * a monk of Entrana 1 of 13).
 */
export function clickLapsed(
    from: BotWorldState,
    npcIn: (s: BotWorldState) => NearbyNpc | undefined,
): (s: BotWorldState) => boolean {
    let at = posOf(from);
    let since = from.tick + CLICK_TICKS;
    return s => {
        const now = posOf(s);
        if (now.x !== at.x || now.z !== at.z) {
            at = now;
            since = s.tick;
        }
        const npc = npcIn(s);
        return s.tick - since >= STILL_TICKS && !!npc && chebyshev(now, npc) > 1;
    };
}
