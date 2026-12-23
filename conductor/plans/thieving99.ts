// Guards at Falador to Thieving 55, then Knights of Ardougne to 99, then on until 60k coins are banked.
// Pack: Coins, up to 24 fish (12 Salmon, 12 Trout) and up to 11 Bread.
// Beside the knights it buys 11 Bread from the baker (stock 10, so over two visits) just before a restock or the last coin
// run, which banks it:
// one for Merlin's Crystal's beggar and ten for Death Plateau's Tenzing, so neither quest walks to Ardougne for bread.
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, upTo, walk } from '@conductor/plans/lib/phases';
import { px } from '@conductor/plans/lib/view';
import shop from '@conductor/tasks/shop';
import thieving from '@conductor/tasks/thieving';
import type { PlanView } from '@conductor/lib/plan';
import { KNIGHT_AREA } from '@conductor/plans/lib/knights';

const guardArea = { x: 3006, z: 3321, radius: 8 };
const falBank = place('bank:falador-east-bank').area(5);
const ardBank = { x: 2657, z: 3285, radius: 4 };
const food = /^(swordfish|tuna|salmon|trout)$/i;
const foodList = ['Swordfish', 'Tuna', 'Salmon', 'Trout'];
const nearArdougne = (v: PlanView): boolean => px(v) < 2720;
const total = (v: PlanView): number => v.coins + (v.bank('Coins') ?? 0);
const goalMet = (v: PlanView): boolean => v.level('Thieving') >= 99 && total(v) >= 60000;
const withdraw = [upTo('Salmon', 12), upTo('Trout', 12)];
const BREAD = 11;
// A loaf is 12 gp at the baker's full stock; the price rises as it runs out.
const BREAD_GP = 20;
const breadShort = (v: PlanView): number => BREAD - v.inv('Bread') - (v.bank('Bread') ?? 0);

export default definePlan({
    name: 'thieving99',
    description:
        'Falador guards to 55, Ardougne knights to 99, then until 60k coins banked, with 11 Bread for later quests',
    until: v => v.level('Thieving') >= 99 && v.inv('Coins') === 0 && (v.bank('Coins') ?? 0) >= 60000,
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    phases: [
        // Right before a bank run that takes it (a restock, or the last coin run): held longer, the low-HP guard would eat it.
        phase(
            shop,
            v => ({
                npc: 'Baker',
                at: { x: 2656, z: 3314 },
                buy: [{ item: 'Bread', count: breadShort(v), minCount: 1 }],
            }),
            {
                name: 'buy-bread',
                when: v =>
                    nearArdougne(v) &&
                    !v.robbed('Baker') &&
                    v.level('Thieving') >= 55 &&
                    (v.inv(food) === 0 || goalMet(v)) &&
                    // none in the pack: a second visit at once would find the stall out of stock
                    v.inv('Bread') === 0 &&
                    v.bank('Bread') !== undefined &&
                    breadShort(v) > 0 &&
                    v.coins >= breadShort(v) * BREAD_GP,
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        bankAt(
            'bank-coins',
            ardBank,
            { keep: foodList },
            v => nearArdougne(v) && v.level('Thieving') >= 99 && goalMet(v) && v.inv('Coins') > 0,
        ),
        phase(
            thieving,
            { npc: 'Knight of Ardougne', area: KNIGHT_AREA, food: foodList, eatBelow: 0.6 },
            {
                name: 'knights',
                when: v => v.inv(food) > 0 && nearArdougne(v) && v.level('Thieving') >= 55 && !goalMet(v),
                until: v => v.inv(food) === 0 || goalMet(v),
            },
        ),
        bankAt('restock-ard', ardBank, { keep: [], take: withdraw }, v => nearArdougne(v) && v.inv(food) === 0),
        bankAt(
            'stock-up',
            falBank,
            { keep: [], take: withdraw },
            v => !nearArdougne(v) && v.level('Thieving') >= 55 && v.inv(food) < 20 && v.runs('stock-up') < 2,
        ),
        walk('to-ardougne', { x: 2659, z: 3290 }, v => !nearArdougne(v) && v.level('Thieving') >= 55, undefined, {
            tolerance: 6,
            waypoints: [
                { x: 2800, z: 3440 },
                { x: 2725, z: 3485 },
            ],
        }),
        phase(
            thieving,
            { npc: 'Guard', area: guardArea, food: ['Trout', 'Salmon'], eatBelow: 0.6 },
            {
                name: 'guards',
                when: v => v.inv(food) > 0 && v.level('Thieving') < 55,
                until: v => v.level('Thieving') >= 55,
            },
        ),
        bankAt(
            'restock-fal',
            falBank,
            { keep: [], take: [upTo('Salmon', 14), upTo('Trout', 14)] },
            v => v.inv(food) === 0 && v.level('Thieving') < 55,
        ),
    ],
});
