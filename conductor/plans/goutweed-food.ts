// The fish the goutweed trips eat (plans/goutweed-potions.ts): food-stock until they are banked. Any fish healing
// GOUTWEED_MIN_HEAL or more counts (lib/food.ts).
import { bankHp } from '@conductor/lib/food';
import { foodStock } from '@conductor/plans/food-stock';
import { GOUTWEED_EATEN, goutweedHp } from '@conductor/plans/lib/ironman';

export default foodStock(goutweedHp, 'goutweed-food', v => bankHp(v, GOUTWEED_EATEN), 'fish healing 10 or more');
