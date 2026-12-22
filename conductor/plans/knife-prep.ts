// Knife prep: two Knives (6 gp each, stock 10) from Shantay's shop at the Shantay Pass (no pass needed at the stall).
// Lost City's law-rune plan and later Fletching both need one.
import { definePlan } from '@conductor/lib/plan';
import { buy } from '@conductor/plans/lib/phases';

export default definePlan({
    name: 'knife-prep',
    spells: true,
    description: 'Buy two Knives from the Shantay Pass shop.',
    until: v => v.inv('Knife') >= 2,
    progress: v => v.inv('Knife'),
    kit: [{ item: 'Coins', count: 20 }],
    phases: [
        buy(
            'shop-knife',
            'Shantay',
            { x: 3304, z: 3123 },
            [{ item: 'Knife', count: 2, maxUnitPrice: 10 }],
            v => v.inv('Knife') < 2,
            {
                maxFails: 3,
            },
        ),
    ],
});
