// Guards at Falador to Thieving 55, then Knights of Ardougne to 99, then on until 60k coins are banked.
// Pack: Coins 1 + 24 fish (12 Salmon, 12 Trout) at most.
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import bank from '@conductor/tasks/bank';
import thieving from '@conductor/tasks/thieving';
import travel from '@conductor/tasks/travel';
import type { PlanView } from '@conductor/lib/plan';

const guardArea = { x: 3006, z: 3321, radius: 8 };
const falBank = place('bank:falador-east-bank').area(5);
const knightArea = { x: 2659, z: 3308, radius: 20 };
const ardBank = { x: 2657, z: 3285, radius: 4 };
const food = /^(swordfish|tuna|salmon|trout)$/i;
const foodList = ['Swordfish', 'Tuna', 'Salmon', 'Trout'];
const nearArdougne = (v: PlanView): boolean => (v.state.player?.worldX ?? 0) < 2720;
const total = (v: PlanView): number => v.coins + (v.bank('Coins') ?? 0);
const goalMet = (v: PlanView): boolean => v.level('Thieving') >= 99 && total(v) >= 60000;
const withdraw = [
    { item: 'Salmon', count: 12, upTo: true },
    { item: 'Trout', count: 12, upTo: true },
];

export default definePlan({
    name: 'thieving99',
    method: 'guard-then-knight-pickpocket',
    description: 'Falador guards to 55, Ardougne knights to 99, then until 60k coins banked',
    until: v => v.level('Thieving') >= 99 && v.inv('Coins') === 0 && (v.bank('Coins') ?? 0) >= 60000,
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    phases: [
        phase(
            bank,
            { area: ardBank, deposit: [], depositAllExcept: foodList },
            {
                name: 'bank-coins',
                when: v => nearArdougne(v) && v.level('Thieving') >= 99 && goalMet(v) && v.inv('Coins') > 0,
            },
        ),
        phase(
            thieving,
            { npc: 'Knight of Ardougne', area: knightArea, food: foodList, eatBelow: 0.6 },
            {
                name: 'knights',
                when: v => v.inv(food) > 0 && nearArdougne(v) && v.level('Thieving') >= 55 && !goalMet(v),
                until: v => v.inv(food) === 0 || goalMet(v),
            },
        ),
        phase(
            bank,
            { area: ardBank, deposit: [], depositAllExcept: [], withdraw },
            { name: 'restock-ard', when: v => nearArdougne(v) && v.inv(food) === 0 },
        ),
        phase(
            bank,
            { area: falBank, depositAllExcept: [], withdraw },
            {
                name: 'stock-up',
                when: v => !nearArdougne(v) && v.level('Thieving') >= 55 && v.inv(food) < 20 && v.runs('stock-up') < 2,
            },
        ),
        phase(
            travel,
            {
                to: { x: 2659, z: 3290 },
                tolerance: 6,
                waypoints: [
                    { x: 2800, z: 3440 },
                    { x: 2725, z: 3485 },
                ],
            },
            { name: 'to-ardougne', when: v => !nearArdougne(v) && v.level('Thieving') >= 55 },
        ),
        phase(
            thieving,
            { npc: 'Guard', area: guardArea, food: ['Trout', 'Salmon'], eatBelow: 0.6 },
            {
                name: 'guards',
                when: v => v.inv(food) > 0 && v.level('Thieving') < 55,
                until: v => v.level('Thieving') >= 55,
            },
        ),
        phase(
            bank,
            {
                area: falBank,
                depositAllExcept: [],
                withdraw: [
                    { item: 'Salmon', count: 14, upTo: true },
                    { item: 'Trout', count: 14, upTo: true },
                ],
            },
            { name: 'restock-fal', when: v => v.inv(food) === 0 && v.level('Thieving') < 55 },
        ),
    ],
});
