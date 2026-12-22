// Pickpocket Knights of Ardougne with swordfish/tuna from the bank; coins and food at Ardougne South.
import { definePlan, phase } from '@conductor/lib/plan';
import { bankAt, upTo, walk } from '@conductor/plans/lib/phases';
import { px } from '@conductor/plans/lib/view';
import thieving from '@conductor/tasks/thieving';
import type { PlanView } from '@conductor/lib/plan';
import { KNIGHT_AREA } from '@conductor/plans/lib/knights';

const bankArea = { x: 2657, z: 3285, radius: 4 };
const food = /^(swordfish|tuna|salmon|trout)$/i;
const nearArdougne = (v: PlanView): boolean => px(v) < 2720;
// A success pays into the Coins stack or a free slot; a full pack with no Coins stack loses every payout.
const coinsLost = (v: PlanView): boolean => v.inv('Coins') === 0 && v.state.inventory.length >= 28;
const bankFood = (v: PlanView): number =>
    (v.bank('Swordfish') ?? 0) + (v.bank('Tuna') ?? 0) + (v.bank('Salmon') ?? 0) + (v.bank('Trout') ?? 0);

export default definePlan({
    name: 'knight-thieve-bankfood',
    method: 'knight-ardougne-pickpocket',
    description: 'Knights of Ardougne with banked swordfish/tuna; coins banked at Ardougne South',
    until: v => v.level('Thieving') >= 99,
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    phases: [
        bankAt(
            'clear-pack',
            bankArea,
            { keep: ['Swordfish', 'Tuna', 'Salmon', 'Trout'] },
            v => nearArdougne(v) && coinsLost(v),
        ),
        phase(
            thieving,
            {
                npc: 'Knight of Ardougne',
                area: KNIGHT_AREA,
                food: ['Swordfish', 'Tuna', 'Salmon', 'Trout'],
                eatBelow: 0.6,
            },
            { when: v => v.inv(food) > 0 && nearArdougne(v), until: v => v.inv(food) === 0 },
        ),
        bankAt(
            'restock',
            bankArea,
            { keep: [], take: [upTo('Swordfish', 16), upTo('Tuna', 8)] },
            v => nearArdougne(v) && v.inv(food) === 0 && (v.bank('Swordfish') === undefined || bankFood(v) > 0),
        ),
        walk('to-ardougne', { x: 2659, z: 3290 }, v => !nearArdougne(v), undefined, {
            tolerance: 6,
            waypoints: [
                { x: 2800, z: 3440 },
                { x: 2725, z: 3485 },
            ],
        }),
    ],
});
