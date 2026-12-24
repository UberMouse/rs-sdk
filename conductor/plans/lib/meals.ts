// Food of any kind for a quest's leg: whatever an account has caught by then. What a pack still lacks is counted in the
// Hitpoints it heals, for six Trout are no six Sharks; what a bank visit takes is counted in pieces, the best first.
// A visit's `keep` names no food: a leg before may have left a pack full of it, and what is kept without a number has no end.
import { foodOf, FOODS, fishPattern, packHp } from '@conductor/lib/food';
import { free } from '@conductor/plans/lib/quest-facts';
import { all, tally } from '@conductor/plans/lib/quest-steps';

/** The Hitpoints the pack's food heals. */
export const foodHp = tally(v => packHp(v));
/** No slot free and nothing to eat for one: only a bank helps, for the rest of the pack may be another quest's. */
export const stuffed = all(free.none, foodHp.none);
/** The least that ten pieces of food heal, all of them the poorest kind counted (Trout). */
export const TEN_MEALS = 70;
/** Brings the pack to `count` pieces of food, less where the bank has less. */
export const meals = (count: number) => ({ fill: foodOf(), count });
/** What a plan's `bankNeeds` ask for. */
export const mealsNeeded = (count: number) => ({ item: foodOf(), count });
/** Any food, for `eat`. */
export const ANY_FOOD = fishPattern().source;
/** Any food, for a fight. */
export const FIGHT_FOOD = [...FOODS];
