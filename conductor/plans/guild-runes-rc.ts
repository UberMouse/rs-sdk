// The Magic Guild visit before Runecraft: law, water and air runes for every teleport-loop trip left.
import { guildRunes } from '@conductor/plans/lib/guild-runes';
import { runecraftRunes } from '@conductor/plans/lib/ironman';

// Bought in this order: the Law runes last, so coins that run short leave fewer trips rather than none.
export const RC_VISIT = { 'Water rune': runecraftRunes, 'Air rune': runecraftRunes, 'Law rune': runecraftRunes };

export default guildRunes(
    'guild-runes-rc',
    'Law, Water and Air runes at the Magic Guild store for the Runecraft teleport loop',
    RC_VISIT,
);
