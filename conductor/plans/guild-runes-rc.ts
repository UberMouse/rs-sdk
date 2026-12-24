// The Magic Guild visit before Runecraft: law, water and air runes for every teleport-loop trip left. Part 9's Herblore
// visits it too when Slayer cast its Law runes, or when all of Herblore was put off until then.
import type { PlanView } from '@conductor/lib/plan';
import { MAX_XP } from '@conductor/lib/xp';
import { noGrass, xpInHand } from '@conductor/plans/lib/goutweed-brewing';
import { guildRunes, runesCostEmpty } from '@conductor/plans/lib/guild-runes';
import {
    barsShort,
    herbloreDone,
    LAW_TRIPS,
    owned,
    runecraftLaws,
    runecraftRunes,
    xpOf,
} from '@conductor/plans/lib/ironman';

/** Herblore XP the banked leaves do not brew: goutweed still to steal. */
export const toSteal = (v: PlanView) => (herbloreDone(v) ? 0 : Math.max(0, MAX_XP - xpInHand(v)));
/** Laws over what the trips take. */
const HERBLORE_SPARE = 10;
/** The least the plan begins a trip with (3), and what a storeroom trip casts (4). */
const A_ROUND = 7;
/**
 * XP of goutweed a Law rune steals: 56 went on the 439,000 XP of the runs below. Without Snape grass a trip's herbs pay less
 * (126 went on 504,000 XP: lonetree, 2026-12-24).
 */
const STOLEN_PER_LAW = 7_000;
const STOLEN_PER_LAW_GRASSLESS = 4_000;
/** The potions still to brew take trips for Vials (3 Laws each) and scales (1): 9 to 18 Laws over the last 646,000 XP. */
const BREWED_PER_TRIP = 100_000;
const LAWS_PER_TRIP = 3;
/**
 * Law runes for the rest of Herblore: what the storeroom trips, the Vial and scale trips and the wines (a cast each) take.
 * From 352,721 XP two accounts cast 98 and 83, from 694,017 XP two cast 26 and 32 (2026-12-24, Vial shelves bare and full).
 * With less they ran out near the end, and went back to the Guild up to four times. What is over, Runecraft casts.
 */
export const herbloreLaws = (v: PlanView) =>
    herbloreDone(v)
        ? 0
        : HERBLORE_SPARE +
          Math.ceil(toSteal(v) / (noGrass(v) ? STOLEN_PER_LAW_GRASSLESS : STOLEN_PER_LAW)) +
          LAWS_PER_TRIP * Math.ceil((MAX_XP - xpOf(v, 'Herblore')) / BREWED_PER_TRIP) +
          Math.max(0, owned(v, 'Dwarf weed') - owned(v, 'Wine of zamorak'));
/**
 * Low enough to go to the Guild, which then sells the full number. With more the trips go on, as a visit later costs the same
 * walk as one now, and the shelf may be bare: 80 Laws in hand take Herblore from 84 to about 95. `spent`: Laws about to be cast.
 */
export const herbloreLawsLow = (v: PlanView, spent = 0) =>
    owned(v, 'Law rune') - spent < Math.min(A_ROUND, herbloreLaws(v) - HERBLORE_SPARE);

// Bought in this order, the Law runes last: coins that run short leave only Law runes unbought.
export const RC_VISIT = {
    'Water rune': runecraftRunes,
    // a Law altar trip takes 6 Air and a Fire rune, a body trip 3 Air
    'Air rune': (v: PlanView) => runecraftRunes(v) && runecraftRunes(v) + 3 * LAW_TRIPS,
    ...(LAW_TRIPS && { 'Fire rune': (v: PlanView) => (runecraftRunes(v) ? LAW_TRIPS + 6 : 0) }),
    'Law rune': runecraftLaws,
};
/** Coins for what is short of that at a shelf others have emptied. */
export const rcVisitCoins = (v: PlanView): number => runesCostEmpty(v, RC_VISIT);
/** What the plan buys. What Slayer's herbs leave of Herblore takes fewer Laws than the loop: only a Herblore put off takes more. */
export const VISIT = {
    ...RC_VISIT,
    'Law rune': (v: PlanView) => Math.max(runecraftLaws(v), herbloreLaws(v)),
    // One a bar part 6's shelf was short of, none when it was not: the more visits, the more have come back. Last, and not before
    // Herblore is done, whose visit would take the coins of the loop's runes.
    'Nature rune': (v: PlanView) => (herbloreDone(v) ? barsShort(v) : 0),
};

export default guildRunes(
    'guild-runes-rc',
    'Law, Water and Air runes at the Magic Guild store for the Runecraft teleport loop, and Law runes for what is left of Herblore',
    VISIT,
    {
        // Every trip's casts and Herblore's, of which the loop else makes most at the Law altar. 27 Laws save such a trip (310
        // ticks), which 1.3 body trips of 175 stand in for. Played to 99: 231 of them saved 495 ticks, 141 saved 302 (2026-12-24).
        more: {
            item: 'Law rune',
            count: v => runecraftRunes(v) + herbloreLaws(v) - owned(v, 'Law rune'),
        },
    },
);
