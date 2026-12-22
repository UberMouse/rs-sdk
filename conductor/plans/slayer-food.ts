// The food for the fresh Iron Man's Slayer block, 1 to 99: kebabs bought at Al Kharid (kebab-stock) until, with the
// fish already banked, what the block still needs is banked. A kebab costs about 2 ticks, fished food about 2.5 a
// hitpoint (learnings/food.md); the restock takes the banked fish first.
import { bankHp, FISH, foodHeal, KEBAB } from '@conductor/lib/food';
import type { PlanView } from '@conductor/lib/plan';
import { kebabStock } from '@conductor/plans/kebab-stock';
import { slayerHp } from '@conductor/plans/lib/ironman';

/** Kebabs to have banked: the HP the block still needs that the banked fish do not heal. */
export const slayerKebabs = (v: PlanView) => Math.max(0, Math.ceil((slayerHp(v) - bankHp(v, FISH)) / foodHeal(KEBAB)));

export default kebabStock(slayerKebabs, 'slayer-food');
