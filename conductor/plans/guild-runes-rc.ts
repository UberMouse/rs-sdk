// The Magic Guild visit before Runecraft: law, water and air runes for every teleport-loop trip left.
import { guildRunes } from '@conductor/plans/lib/guild-runes';
import { LAW_TRIPS, runecraftLaws, runecraftRunes } from '@conductor/plans/lib/ironman';

// Bought in this order, the Law runes last: coins that run short leave only Law runes unbought.
export const RC_VISIT = {
    'Water rune': runecraftRunes,
    'Air rune': runecraftRunes,
    // a Law altar trip takes a Fire rune, and 6 Air
    ...(LAW_TRIPS && { 'Fire rune': () => 30 }),
    'Law rune': runecraftLaws,
};

export default guildRunes(
    'guild-runes-rc',
    'Law, Water and Air runes at the Magic Guild store for the Runecraft teleport loop',
    RC_VISIT,
);
