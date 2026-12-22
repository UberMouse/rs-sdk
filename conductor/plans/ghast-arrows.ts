// The ghasts' arrows: 600 Steel for Ranged 50 to 99 (c5time5 used all of its 550; the 500 Iron of ranged-prep's starter
// cover 40 to 50 and are the reserve), bought at Lowe's and banked at Varrock East.
import { place } from '@conductor/lib/places';
import { stockPlan } from '@conductor/plans/lib/stock';

export const GHAST_STEEL = 600;

export default stockPlan(
    'ghast-arrows',
    `Bank ${GHAST_STEEL} Steel arrows for the ghasts from Lowe in Varrock`,
    [
        {
            item: 'Steel arrow',
            count: () => GHAST_STEEL,
            npc: 'Lowe',
            at: { x: 3232, z: 3423 },
            stock: 200,
            // 12 and 1% of base more for each sold
            price: 60,
            stackable: true,
        },
    ],
    place('bank:varrock-east-bank').area(3),
);
