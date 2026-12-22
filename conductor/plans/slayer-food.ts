// The fish for the fresh Iron Man's Slayer block, 1 to 99: food-stock until what the block still needs is banked.
import { foodStock } from '@conductor/plans/food-stock';
import { slayerFish } from '@conductor/plans/lib/ironman';

export default foodStock(slayerFish, 'slayer-food');
