// The fish the goutweed trips eat (plans/goutweed-potions.ts): food-stock until they are banked. Any fish healing
// GOUTWEED_MIN_HEAL or more counts (lib/food.ts).
import { bankHp } from '@conductor/lib/food';
import type { PlanView } from '@conductor/lib/plan';
import { foodStock } from '@conductor/plans/food-stock';
import { toSteal } from '@conductor/plans/guild-runes-rc';
import { GOUTWEED_EATEN, goutweedHp } from '@conductor/plans/lib/ironman';

/**
 * Fish HP for the goutweed still to steal, which the banked leaves lessen: c6fresh1 fished 1,316 HP in 1,736 ticks after
 * Slayer with 90,927 XP left to steal, about 300 HP of fish.
 */
export const stealHp = (v: PlanView) => goutweedHp(v, toSteal(v));

export default foodStock(stealHp, 'goutweed-food', v => bankHp(v, GOUTWEED_EATEN), 'fish healing 10 or more');
