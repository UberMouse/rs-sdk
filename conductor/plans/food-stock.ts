// Catherby: harpoon fishing -> range cooking -> bank cooked sharks and swordfish until N are banked (Slayer's food).
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, buy, one, upTo, walk } from '@conductor/plans/lib/phases';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import type { PlanView } from '@conductor/lib/plan';

const cooked = /^(shark|swordfish|tuna|trout|salmon)$/i;
const rawAny = /^raw /i;
const range = place('range:catherby', { near: { x: 2817, z: 3443 } }).area(5);
const bankArea = place('bank:catherby-bank').area(3);
const KEEP = ['Harpoon', 'Coins'];

/** Sharks and swordfish in the bank (known once a bank phase has opened it). */
export const bankedFood = (v: PlanView): number => (v.bank('Shark') ?? 0) + (v.bank('Swordfish') ?? 0);

// A run asks for another count from a draft plan file:
// `import { foodStock } from '@conductor/plans/food-stock'; export default foodStock(600);`
// The count is checked against the bank, so the last catch is banked (bank-cooked) before the plan ends.
export const foodStock = (
    target: number | ((v: PlanView) => number),
    name = 'food-stock',
    stock: (v: PlanView) => number = bankedFood,
    banks = 'sharks and swordfish',
) =>
    definePlan({
        name,
        description: `Harry harpoon -> Catherby harpoon fishing -> range cooking -> bank cooked ${banks}`,
        until: v =>
            v.bank('Swordfish') !== undefined &&
            stock(v) >= (typeof target === 'number' ? target : target(v)) &&
            v.inv(cooked) === 0,
        requires: {
            'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5,
            'fishing 50+': v => v.level('Fishing') >= 50,
        },
        phases: [
            walk(
                'to-catherby',
                { x: 2812, z: 3441 },
                v => v.runs('prep') === 0 && !v.within({ x: 2812, z: 3441, radius: 15 }),
                undefined,
                {
                    waypoints: [
                        { x: 2725, z: 3485 },
                        { x: 2800, z: 3440 },
                    ],
                },
            ),
            // the coins, when the bank has them, are for Harry's harpoon when it holds none
            bankAt(
                'prep',
                bankArea,
                { keep: ['Coins'], take: [upTo('Harpoon', 1), upTo('Coins', 100)] },
                v => v.runs('prep') === 0,
            ),
            buy(
                'buy-harpoon',
                'Harry',
                { x: 2836, z: 3441 },
                one('Harpoon'),
                v => v.runs('prep') > 0 && v.inv('Harpoon') === 0 && v.inv('Coins') >= 100,
                { obtains: ['Harpoon'] },
            ),
            bankAt('bank-cooked', bankArea, { keep: KEEP }, v => v.inv(cooked) > 0 && v.inv(rawAny) === 0),
            phase(
                cooking,
                { food: 'Raw shark', area: range, dropBurnt: true },
                { name: 'cook-shark', when: v => v.inv('Raw shark') > 0, onFail: 'continue' },
            ),
            phase(
                cooking,
                { food: 'Raw swordfish', area: range, dropBurnt: true },
                { name: 'cook-swordfish', when: v => v.inv('Raw swordfish') > 0, onFail: 'continue' },
            ),
            phase(
                cooking,
                { food: 'Raw tuna', area: range, dropBurnt: true },
                { name: 'cook-tuna', when: v => v.inv('Raw tuna') > 0 },
            ),
            phase(fishing, {
                method: 'harpoon',
                fallback: 'shark',
                onFull: 'stop',
                area: { x: 2848, z: 3427, radius: 15 },
            }),
        ],
    });

// The fresh Iron Man route's top-up: conductor/docs/route-342k.md right-sizes food-stock to about 150 (the Catherby legs
// already bank surplus fish); 200 leaves a margin over it.
export const IRONMAN_FOOD = 200;
export default foodStock(IRONMAN_FOOD);
