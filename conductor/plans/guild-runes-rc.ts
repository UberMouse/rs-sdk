// The Magic Guild visit before Runecraft: law, water and air runes for every teleport-loop trip left. Part 9's Herblore
// visits it too when Slayer cast its Law runes, or when all of Herblore was put off until then.
import type { PlanView } from '@conductor/lib/plan';
import { MAX_XP } from '@conductor/lib/xp';
import { noGrass, xpInHand } from '@conductor/plans/goutweed-potions';
import { guildRunes } from '@conductor/plans/lib/guild-runes';
import { herbloreDone, LAW_TRIPS, naturesWanted, runecraftLaws, runecraftRunes } from '@conductor/plans/lib/ironman';

/** Herblore XP the banked leaves do not brew: goutweed still to steal. */
export const toSteal = (v: PlanView) => (herbloreDone(v) ? 0 : Math.max(0, MAX_XP - xpInHand(v)));
/** Law runes for the rest of Herblore: 108 went on 697,000 XP of goutweed (c5time5), and a few casts to brew what is banked. */
export const herbloreLaws = (v: PlanView) =>
    herbloreDone(v) ? 0 : noGrass(v) ? grasslessLaws(v) : 6 + Math.ceil(toSteal(v) / 6_500);
/**
 * Without Snape grass a trip's herbs pay less (126 went on 504,000 XP: lonetree, 2026-12-24), and the banked Dwarf weed is
 * needed, a cast a wine.
 */
const grasslessLaws = (v: PlanView) => 6 + Math.ceil(toSteal(v) / 4_000) + (v.bank('Dwarf weed') ?? 0);

// Bought in this order, the Law runes last: coins that run short leave only Law runes unbought.
export const RC_VISIT = {
    'Water rune': runecraftRunes,
    // a Law altar trip takes 6 Air and a Fire rune, a body trip 3 Air
    'Air rune': (v: PlanView) => runecraftRunes(v) && runecraftRunes(v) + 3 * LAW_TRIPS,
    ...(LAW_TRIPS && { 'Fire rune': (v: PlanView) => (runecraftRunes(v) ? LAW_TRIPS + 6 : 0) }),
    'Law rune': runecraftLaws,
};
/** What the plan buys. What Slayer's herbs leave of Herblore takes fewer Laws than the loop: only a Herblore put off takes more. */
export const VISIT = {
    ...RC_VISIT,
    'Law rune': (v: PlanView) => Math.max(runecraftLaws(v), herbloreLaws(v)),
    // What part 6's shelf was short of, none when it was not: the more visits, the more have come back. Last, and not before
    // Herblore is done, whose visit would take the coins of the loop's runes.
    'Nature rune': (v: PlanView) => (herbloreDone(v) ? naturesWanted(v) : 0),
};

export default guildRunes(
    'guild-runes-rc',
    'Law, Water and Air runes at the Magic Guild store for the Runecraft teleport loop, and Law runes for what is left of Herblore',
    VISIT,
);
