// The fish plan ghast-prayer eats: food-stock until they are banked. The kebabs a Slayer
// block leaves do not count, as the hunt takes only what heals GOUTWEED_MIN_HEAL or more.
import { bankHp } from '@conductor/lib/food';
import type { PlanView } from '@conductor/lib/plan';
import { MAX_XP } from '@conductor/lib/xp';
import { foodStock } from '@conductor/plans/food-stock';
import { GOUTWEED_EATEN, xpOf } from '@conductor/plans/lib/ironman';

/**
 * Prayer XP a fish hitpoint lasts, with a margin. Two runs lasted about 780: 8 packs of 6 (Swordfish and Tuna), some 480 HP, for the
 * 375,000 XP from Prayer 92 (2026-12-23), and fish for 780 bought the 447,000 from 89 with 5 Tuna left, under a tenth of them (public
 * server, 20,150 ticks, 2026-12-24). What is over Herblore eats, next.
 */
const XP_A_HP = 650;
/** A pack of six of the strongest. */
const LEAST_HP = 120;
/** Fish HP for the Prayer still to train. */
export const ghastHp = (v: PlanView) =>
    v.level('Prayer') >= 99 ? 0 : Math.max(LEAST_HP, Math.ceil((MAX_XP - xpOf(v, 'Prayer')) / XP_A_HP));

export default foodStock(ghastHp, 'ghast-food', v => bankHp(v, GOUTWEED_EATEN), 'fish healing 10 or more');
