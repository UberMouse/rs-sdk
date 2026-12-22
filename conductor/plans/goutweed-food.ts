// The Swordfish the goutweed trips eat (plans/goutweed-potions.ts eats no other fish): food-stock until they are banked.
import { foodStock } from '@conductor/plans/food-stock';
import { goutweedFish } from '@conductor/plans/lib/ironman';

export default foodStock(
    goutweedFish,
    'goutweed-food',
    v => v.bank('Swordfish') ?? 0,
    'swordfish (and sharks) until the swordfish are banked',
);
