// The Magic Guild visit before Runecraft: law, water and air runes for every teleport-loop trip left.
import { guildRunes } from '@conductor/plans/lib/guild-runes';
import { runecraftRunes } from '@conductor/plans/lib/ironman';

// Bought in this order, the Law runes last: coins that run short fail the plan with the Water and Air already bought.
export const RC_VISIT = { 'Water rune': runecraftRunes, 'Air rune': runecraftRunes, 'Law rune': runecraftRunes };

export default guildRunes(
    'guild-runes-rc',
    'Law, Water and Air runes at the Magic Guild store for the Runecraft teleport loop',
    RC_VISIT,
);
