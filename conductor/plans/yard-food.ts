// The food plan bone-yard-prayer eats: food-stock until any fish, kebabs too, make up a trip and a pack lost to a death. Its own
// amount, whatever Herblore still wants: with Herblore done plan goutweed-food fishes for nothing.
import { bankHp } from '@conductor/lib/food';
import { foodStock } from '@conductor/plans/food-stock';

/**
 * Food HP for the Bone Yard: some 29 Swordfish, where a trip takes 26 pieces and the leg from Prayer 89 ate 14 (c5time5). A death
 * costs the pack, and the leg fishes again after it when less than this is left.
 */
export const YARD_HP = 400;

export default foodStock(YARD_HP, 'yard-food', v => bankHp(v), 'food');
