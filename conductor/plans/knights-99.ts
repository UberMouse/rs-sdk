// Knights of Ardougne from Thieving 55 to 99 for an account with a few hundred coins and no food (conductor/docs/route-342k.md, Part I):
// it eats what the Baker beside them sells (10 Bread, 3 Cakes, 8 Chocolate slices, about 120 Hitpoints a visit), so it
// walks to no bank after the first. The knights' 50 coins each pay for it many times over.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt } from '@conductor/plans/lib/phases';
import shop from '@conductor/tasks/shop';
import thieving from '@conductor/tasks/thieving';
import { STALL_FOOD } from '@conductor/plans/lib/named';

const isFood = new RegExp(`^(${STALL_FOOD.join('|')})$`, 'i');
const food = (v: PlanView) => v.inv(isFood);
const KNIGHTS = { x: 2659, z: 3308, radius: 20 };

export default definePlan({
    name: 'knights-99',
    description:
        "Knights of Ardougne from Thieving 55 to 99 on the Baker's bread and cakes, from a few hundred coins and no food.",
    until: v => v.level('Thieving') >= 99,
    requires: { 'Thieving 55+': v => v.level('Thieving') >= 55 },
    phases: [
        // The quests' leftovers: food needs the room.
        bankAt(
            'stash',
            place('bank:ardougne-south-bank').area(4),
            { keep: ['Coins', ...STALL_FOOD] },
            v => v.runs('stash') === 0,
        ),
        phase(
            shop,
            {
                npc: 'Baker',
                at: { x: 2656, z: 3314 },
                // Bread first: it restocks fastest, and a sold-out line ends the visit
                buy: [
                    { item: STALL_FOOD[0], count: 10, minCount: 1 },
                    { item: STALL_FOOD[1], count: 3, minCount: 1 },
                    { item: STALL_FOOD[4], count: 8, minCount: 1 },
                ],
            },
            {
                name: 'buy-food',
                // Below 60% of its Hitpoints with nothing to eat the thieving stands still, so buy while there is some left
                when: v => food(v) < 2 && v.coins >= 60 && v.last?.phase !== 'buy-food',
                onFail: 'continue',
            },
        ),
        phase(
            thieving,
            { npc: 'Knight of Ardougne', area: KNIGHTS, food: STALL_FOOD, eatBelow: 0.35 },
            {
                name: 'knights',
                // A stun landing with an eat discards it, and the low-HP guard then fails the run: run it again, to eat
                onFail: 'retry',
                maxFails: 5,
                until: v => v.level('Thieving') >= 99 || (food(v) < 2 && v.hp.current < 0.7 * v.hp.max),
            },
        ),
    ],
});
