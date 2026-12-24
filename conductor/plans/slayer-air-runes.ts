// Air runes in the middle of the Slayer block: every teleport takes 3 to 5, the way out of a lost fight included, and the
// Magic Guild's of the block's start ran out at Slayer 94 (c6fresh1). Aubury's, beside the Varrock East bank.
import { place } from '@conductor/lib/places';
import { stockPlan } from '@conductor/plans/lib/stock';

/** Air runes to own after the visit, and the count under which it is made. */
export const AIR_STOCK = 120;
export const AIR_LOW = 60;

export default stockPlan(
    'slayer-air-runes',
    `Have ${AIR_STOCK} Air runes for the teleports of the Slayer block, from Aubury in Varrock`,
    [
        {
            item: 'Air rune',
            count: () => AIR_STOCK,
            npc: 'Aubury',
            at: { x: 3253, z: 3401 },
            stock: AIR_STOCK,
            price: 30,
            enough: AIR_LOW,
            stackable: true,
            asCoinsReach: true,
        },
    ],
    place('bank:varrock-east-bank').area(3),
);
