// The Magic Guild visit before Runecraft: law, water and air runes for every teleport-loop trip left.
import type { PlanView } from '@conductor/lib/plan';
import { guildRunes } from '@conductor/plans/lib/guild-runes';
import { LAW_TRIPS, runecraftLaws, runecraftRunes } from '@conductor/plans/lib/ironman';

// Bought in this order, the Law runes last: coins that run short leave only Law runes unbought.
export const RC_VISIT = {
    'Water rune': runecraftRunes,
    // a Law altar trip takes 6 Air and a Fire rune, a body trip 3 Air
    'Air rune': (v: PlanView) => runecraftRunes(v) && runecraftRunes(v) + 3 * LAW_TRIPS,
    ...(LAW_TRIPS && { 'Fire rune': (v: PlanView) => (runecraftRunes(v) ? LAW_TRIPS + 6 : 0) }),
    'Law rune': runecraftLaws,
};

export default guildRunes(
    'guild-runes-rc',
    'Law, Water and Air runes at the Magic Guild store for the Runecraft teleport loop',
    RC_VISIT,
);
