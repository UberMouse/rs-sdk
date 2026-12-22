import type { BotWorldState, NearbyNpc } from '../../../sdk/types';
import { CANT_REACH } from '../../actions/messages';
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

/** Ticks from a click until the bot moves on it at the latest. */
const TAKEN_TICKS = 2;
/** Tiles an NPC has walked from where he was clicked before the run is aimed at him again. */
const RE_AIM_TILES = 2;
/** Nearer than this the server's own path follows him, and a new click could land on the tick he is reached. */
const RE_AIM_FROM_TILES = 4;

/**
 * Whether the wizard's Teleport is to be clicked again, judged from the click on state `from`: the server dropped it ("I
 * can't reach that!", or the bot stands still), he is `cutOff` (his door shut on the way), or he has walked off the tile the
 * bot runs to. Never once the teleport has begun: its effect is on the bot from the tick he is reached, 5 before the mine.
 */
export function wizardClickOver(
    from: BotWorldState,
    clicked: NearbyNpc,
    wizardIn: (s: BotWorldState) => NearbyNpc | undefined,
    cutOff: (s: BotWorldState) => boolean,
): (s: BotWorldState) => boolean {
    let at = posOf(from);
    let since = from.tick + TAKEN_TICKS - STILL_TICKS + 1;
    let teleporting = false;
    return s => {
        const now = posOf(s);
        if (now.x !== at.x || now.z !== at.z) {
            at = now;
            since = s.tick;
        }
        if (s.tick > from.tick && (s.player?.spotanimId ?? -1) !== -1) teleporting = true;
        const npc = wizardIn(s);
        if (teleporting || !npc || s.tick - from.tick < TAKEN_TICKS) return false;
        if (cutOff(s) || s.gameMessages.some(m => m.tick > from.tick && CANT_REACH.test(m.text))) return true;
        if (s.tick - since >= STILL_TICKS) return true;
        return chebyshev(npc, clicked) >= RE_AIM_TILES && chebyshev(now, npc) >= RE_AIM_FROM_TILES;
    };
}
