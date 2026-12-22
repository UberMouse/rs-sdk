// The end of Fishing and Cooking 99 after fly-85: 3-tick harpoon at Catherby from about Fishing 85, every catch cooked
// and banked. The same fish feed the goutweed trips, which eat nothing healing under 10 (plans/goutweed-potions.ts).
import { bankHp } from '@conductor/lib/food';
import { foodStock } from '@conductor/plans/food-stock';
import { GOUTWEED_EATEN, goutweedHp } from '@conductor/plans/lib/ironman';

export default foodStock(
    goutweedHp,
    'harpoon-99',
    v => bankHp(v, GOUTWEED_EATEN),
    'fish healing 10 or more (and Fishing and Cooking are 99)',
    v => v.level('Fishing') >= 99 && v.level('Cooking') >= 99,
);
