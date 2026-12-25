// The town teleports a bot in trouble gets out by.
import type { BotWorldState } from '../../../sdk/types';
import { CAST_CLICKS, missingRunes, TELEPORT_WAIT_TICKS, type TeleportName, TELEPORTS } from '../../actions/teleport';
import { findSkill } from '../util';
import { wildernessLevel } from '../wilderness';

/** The town teleports tried, in order: no quest needed. */
export const ESCAPE_SPELLS: readonly TeleportName[] = ['lumbridge', 'varrock', 'falador', 'camelot'];
/** The server refuses a teleport above this Wilderness level. */
const MAX_TELEPORT_WILDERNESS_LEVEL = 20;
/** The teleports tried for a poisoned bot with no food: first the ones that land near a bank on the ground floor. */
export const RECOVERY_SPELLS: readonly TeleportName[] = ['falador', 'varrock', 'camelot', 'lumbridge'];

/** The first escape teleport the bot can cast now (level, runes, outside Wilderness level 21+), if any. */
export function escapeSpell(s: BotWorldState, spells: readonly TeleportName[] = ESCAPE_SPELLS): TeleportName | null {
    const p = s.player;
    if (!p || wildernessLevel(p.level, p.worldX, p.worldZ) > MAX_TELEPORT_WILDERNESS_LEVEL) return null;
    const magic = findSkill(s, 'Magic');
    if (!magic) return null;
    return (
        spells.find(name => magic.level >= TELEPORTS[name].level && missingRunes(s, TELEPORTS[name]).length === 0) ??
        null
    );
}

/** The cast clicks that leave the last one its jump within `left` ticks. */
export const castClicks = (left: number) => Math.min(CAST_CLICKS, left - TELEPORT_WAIT_TICKS + 1);
