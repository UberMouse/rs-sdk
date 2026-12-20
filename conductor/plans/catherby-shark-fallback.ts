// Catherby: buy a harpoon (Harry) -> harpoon tuna/swordfish -> cook at the Catherby range -> bank at Catherby.
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import bank from '@conductor/tasks/bank';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const cooked = /^(shark|swordfish|tuna|trout|salmon)$/i;
const rawAny = /^raw /i;
const range = place('range:catherby', { near: { x: 2817, z: 3443 } }).area(5);
const bankArea = place('bank:catherby-bank').area(3);

export default definePlan({
    name: 'catherby-shark-fallback',
    method: 'swordfish-catherby-cook-bank',
    description: 'Harry harpoon -> Catherby harpoon fishing -> range cooking -> Catherby bank',
    until: v => v.level('Fishing') >= 99 && v.level('Cooking') >= 99,
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    phases: [
        phase(
            travel,
            {
                to: { x: 2812, z: 3441 },
                waypoints: [
                    { x: 2725, z: 3485 },
                    { x: 2800, z: 3440 },
                ],
            },
            { name: 'to-catherby', when: v => v.runs('prep') === 0 && !v.within({ x: 2812, z: 3441, radius: 15 }) },
        ),
        phase(
            bank,
            {
                area: bankArea,
                depositAllExcept: ['Coins'],
                withdraw: [{ item: 'Harpoon', count: 1, upTo: true }],
            },
            { name: 'prep', when: v => v.runs('prep') === 0 },
        ),
        phase(
            shop,
            { npc: 'Harry', at: { x: 2836, z: 3441 }, buy: [{ item: 'Harpoon', count: 1 }] },
            { name: 'buy-harpoon', when: v => v.runs('prep') > 0 && v.inv('Harpoon') === 0 && v.inv('Coins') >= 100 },
        ),
        phase(
            bank,
            { area: bankArea, depositAllExcept: ['Harpoon', 'Coins'] },
            { name: 'bank-cooked', when: v => v.inv(cooked) > 0 && v.inv(rawAny) === 0 },
        ),
        phase(
            bank,
            { area: bankArea, depositAllExcept: ['Harpoon', 'Coins'] },
            { name: 'bank-raw', when: v => v.level('Cooking') >= 99 && v.inv(rawAny) > 0 && v.full },
        ),
        phase(
            cooking,
            { food: 'Raw shark', area: range, dropBurnt: true },
            { name: 'cook-shark', when: v => v.level('Cooking') < 99 && v.inv('Raw shark') > 0, onFail: 'continue' },
        ),
        phase(
            cooking,
            { food: 'Raw swordfish', area: range, dropBurnt: true },
            {
                name: 'cook-swordfish',
                when: v => v.level('Cooking') < 99 && v.inv('Raw swordfish') > 0,
                onFail: 'continue',
            },
        ),
        phase(
            cooking,
            { food: 'Raw tuna', area: range, dropBurnt: true },
            { name: 'cook-tuna', when: v => v.level('Cooking') < 99 && v.inv('Raw tuna') > 0 },
        ),
        phase(
            bank,
            {
                area: bankArea,
                depositAllExcept: ['Harpoon', 'Coins'],
                withdraw: [{ item: 'Raw swordfish', count: 26, upTo: true }],
            },
            {
                name: 'withdraw-swordfish',
                when: v => v.level('Cooking') < 99 && v.inv(rawAny) === 0 && (v.bank('Raw swordfish') ?? 0) > 0,
            },
        ),
        phase(
            bank,
            {
                area: bankArea,
                depositAllExcept: ['Harpoon', 'Coins'],
                withdraw: [{ item: 'Raw tuna', count: 26, upTo: true }],
            },
            {
                name: 'withdraw-tuna',
                when: v => v.level('Cooking') < 99 && v.inv(rawAny) === 0 && (v.bank('Raw tuna') ?? 0) > 0,
            },
        ),
        phase(fishing, {
            method: 'harpoon',
            fallback: 'shark',
            onFull: 'stop',
            area: { x: 2848, z: 3427, radius: 15 },
        }),
    ],
});
