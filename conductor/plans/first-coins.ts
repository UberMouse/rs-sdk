// A fresh account's first coins: Men in Lumbridge until 12 coins are held (with the 25 the tutorial banks, the two Earth
// runes and the rope of the early Waterfall Quest) and Thieving 5, which the Baker's stall in Ardougne asks.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import thieving from '@conductor/tasks/thieving';
import { TUTORIAL_FOOD } from '@conductor/plans/lib/named';

export const FIRST_COINS = 12;
export const enough = (v: PlanView) => v.inv('Coins') >= FIRST_COINS && v.level('Thieving') >= 5;

export default definePlan({
    name: 'first-coins',
    description: 'Men in Lumbridge to 12 coins and Thieving 5',
    until: enough,
    phases: [
        phase(
            thieving,
            { npc: 'Man', area: { x: 3222, z: 3218, level: 0, radius: 10 }, food: TUTORIAL_FOOD },
            { name: 'men' },
        ),
    ],
});
