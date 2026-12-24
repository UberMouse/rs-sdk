// Food of any kind for a quest's leg: whatever an account has caught by then. What a pack still lacks is counted in the
// Hitpoints it heals, for six Trout are no six Sharks, and so is what a leg needs before it starts (`foodShort`); what a
// bank visit takes is counted in pieces, the best first.
// A visit's `keep` names no food: a leg before may have left a pack full of it, and what is kept without a number has no end.
import { foodHeal, foodOf, FOODS, fishPattern, packHp } from '@conductor/lib/food';
import type { PlanView } from '@conductor/lib/plan';
import { free } from '@conductor/plans/lib/quest-facts';
import { all, type Cond, tally } from '@conductor/plans/lib/quest-steps';

/** The Hitpoints the pack's food heals. */
export const foodHp = tally(v => packHp(v));
/** No slot free and nothing to eat for one: only a bank helps, for the rest of the pack may be another quest's. */
export const stuffed = all(free.none, foodHp.none);
/** The least that ten pieces of food heal, all of them the poorest kind counted (Trout). */
export const TEN_MEALS = 70;
/** Brings the pack to `count` pieces of food, less where the bank has less. */
export const meals = (count: number) => ({ fill: foodOf(), count });
/** The Hitpoints that what `meals` may take out of the bank heals, no Trout set aside; undefined before a visit. */
const bankFoodHp = (v: PlanView) =>
    v.bank(foodOf()) === undefined ? undefined : FOODS.reduce((n, f) => n + (v.bank(f) ?? 0) * foodHeal(f), 0);
/** The bank has food to fetch, or was not seen yet. */
export const moreFood: Cond = v => bankFoodHp(v) !== 0;
/**
 * For a plan's `lacks`: how much food pack and bank are short of the `need` Hitpoints that `what` takes, in words; nothing
 * while the bank was not seen. The least a plan sets out with is told this way, in the measure its own steps count in.
 */
export const foodShort = (v: PlanView, need: number, what: string): string[] => {
    const banked = bankFoodHp(v);
    const has = Math.floor(foodHp(v) + (banked ?? 0));
    return banked === undefined || has >= need
        ? []
        : [`food that heals ${need - has} Hitpoints more for ${what} (pack and bank heal ${has} of ${need})`];
};
/** So many pieces for `bankNeeds`. Pieces of what, it does not say: a plan whose steps count Hitpoints uses `foodShort`. */
export const mealsNeeded = (count: number) => ({ item: foodOf(), count });
/** Any food, for `eat`. */
export const ANY_FOOD = fishPattern().source;
/** Any food, for a fight. */
export const FIGHT_FOOD = [...FOODS];
