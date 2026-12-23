// The food for the fresh Iron Man's Slayer block: kebabs bought at Al Kharid (kebab-stock), only for what the banked fish
// do not cover once the goutweed trips' share is left to them. A kebab costs about 2 ticks, fished food about 2.5 a
// hitpoint (learnings/food.md); the restock takes the banked fish first.
import { bankHp, FISH, foodHeal, KEBAB } from '@conductor/lib/food';
import type { PlanView } from '@conductor/lib/plan';
import { kebabStock } from '@conductor/plans/kebab-stock';
import { stealHp } from '@conductor/plans/goutweed-food';
import { slayerHp } from '@conductor/plans/lib/ironman';

/** The HP of `fishHp` the goutweed trips still to make leave over. */
export const spareFishHp = (v: PlanView, fishHp: number) => Math.max(0, fishHp - stealHp(v));

/** Kebabs to have banked: the HP the block needs that the spare banked fish do not heal. */
export const slayerKebabs = (v: PlanView) =>
    Math.max(0, Math.ceil((slayerHp(v) - spareFishHp(v, bankHp(v, FISH))) / foodHeal(KEBAB)));

export default kebabStock(slayerKebabs, 'slayer-food');
