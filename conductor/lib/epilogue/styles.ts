// What may be hitting the bot, in which style, and the protection prayer that stops it. The engine's wait for a fight's end
// (lib/settle-protect.ts) and the owed prayers (lib/owed-prayers.ts) go by the same answers.
import { type BotWorldState, PRAYER_LEVELS } from '../../../sdk/types';
import { prayerIndex, PROTECT_STYLE } from '../../actions/prayer';
import { type HitStyle, npcAttack } from '../combat-data';
import { facingPlayer, recentHitters } from '../interrupts';
import { playerStyles } from '../player-guard';
import { facesListedPlayer } from '../threat';
import { wayPrayerAt } from '../way';

/** An NPC facing a player farther than this (tiles) is taken as someone else's fight, not a ranged attacker. */
export const RANGED_REACH = 10;
/**
 * Ticks a prayer click is given to show before the state is read as what it made of the prayer, or the click is sent again: it is
 * a toggle, and one more undoes one that is only late.
 */
export const PRAYER_LAND_TICKS = 3;

/** The NPCs that may be hitting the bot: those of its recent hits, then those facing it, ranged reach included. */
export function threats(s: BotWorldState): BotWorldState['nearbyNpcs'] {
    // One that faces another listed player is that player's fight, unless it has hit this bot.
    const facing = facingPlayer(s).filter(n => n.distance <= RANGED_REACH && !facesListedPlayer(s, n));
    return [...recentHitters(s), ...facing];
}

/** The styles of the players that attack, then those (lib/combat-data.ts npcAttack) of the `threats`, in their order. */
const threatStyles = (s: BotWorldState): HitStyle[] => [
    ...playerStyles(s),
    ...threats(s).flatMap(n => {
        const all = npcAttack(n.name).styles;
        // An NPC with both hits in melee only beside the bot.
        return (n.distance > 1 ? all.find(x => x !== 'melee') : undefined) ?? all[0] ?? [];
    }),
];

/** Something hits the bot in ranged or magic: standing or a short walk ends no such fight. */
export const shotAt = (s: BotWorldState): boolean => threatStyles(s).some(style => style !== 'melee');

/** All that may be hitting the bot is known, and hits in a way no protection prayer stops (an aberrant specter). */
export const unstoppable = (s: BotWorldState): boolean => {
    const all = threats(s).map(n => npcAttack(n.name));
    return playerStyles(s).length === 0 && all.length > 0 && all.every(how => how.known && how.styles.length === 0);
};

/** The protection prayers (their indices) that stop any of what may be hitting the bot; none with no attacker to read. */
export function protectionsAgainst(s: BotWorldState): number[] {
    return threatStyles(s).map(style => prayerIndex(PROTECT_STYLE[style])!);
}

/**
 * The protection prayer (its index) against what is hitting the bot: the styles of the
 * NPC of each recent hit and of those facing it, a ranged or magic one first (walking does not stop those, and a hit's
 * NPC is only the one the bot faced). In a dangerous stretch (lib/way.ts) its prayer, whatever hits. Null with no attacker
 * to read, or a prayer the bot cannot turn on.
 */
export function protectionAgainst(s: BotWorldState): number | null {
    const way = wayPrayerAt(s);
    if (way !== null) return way;
    const styles = threatStyles(s);
    const style = playerStyles(s)[0] ?? styles.find(x => x !== 'melee') ?? styles[0];
    const index = style && prayerIndex(PROTECT_STYLE[style]);
    if (index === undefined) return null;
    const { prayerPoints, prayerLevel } = s.prayers;
    return prayerPoints > 0 && prayerLevel >= (PRAYER_LEVELS[index] ?? 1) ? index : null;
}
