// The fish the goutweed trips eat (plans/goutweed-potions.ts): food-stock until they are banked. Any fish healing
// GOUTWEED_MIN_HEAL or more counts (lib/food.ts).
import { bankHp } from '@conductor/lib/food';
import type { PlanView } from '@conductor/lib/plan';
import { foodStock } from '@conductor/plans/food-stock';
import { toSteal } from '@conductor/plans/guild-runes-rc';
import { GOUTWEED_EATEN, goutweedTripOwned, herbloreDone, TRIP_ANY_MIX } from '@conductor/plans/lib/ironman';

/**
 * Fish HP for the goutweed still to steal, at goutweedHp's 3.3 a thousand XP: what the banked leaves do not brew, and a
 * trip's while none is owned. By XP alone c6fresh1 fished 1,316 HP in 1,736 ticks after Slayer, where 304 were left to eat.
 */
export const stealHp = (v: PlanView) =>
    herbloreDone(v)
        ? 0
        : Math.max(goutweedTripOwned(v) ? 0 : TRIP_ANY_MIX, Math.min(2400, Math.ceil(toSteal(v) / 300)));

export default foodStock(stealHp, 'goutweed-food', v => bankHp(v, GOUTWEED_EATEN), 'fish healing 10 or more');
