// Iron smithing loop (Smithing 24+): SE Varrock iron -> Lumbridge furnace -> Varrock West anvil -> Varrock West bank.
// Runs until the run's --until (e.g. level:Smithing:N). Routes avoid the Varrock stone circle (3223,3373) with travel waypoints.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import mining from '@conductor/tasks/mining';
import smithing from '@conductor/tasks/smithing';

const anvil = { x: 3188, z: 3421, radius: 5 };
const furnace = { x: 3225, z: 3256, radius: 4 };
const mine = { x: 3285, z: 3365, radius: 10 };
const keep = ['Adamant pickaxe', 'Hammer', 'Bronze sword', 'Wooden shield', 'Coins'];
const products = /^iron (kiteshield|battleaxe|warhammer)$/i;
const far = (v: PlanView, c: { x: number; z: number }, r: number) => !nearSpot(v, c, r);

export default definePlan({
    name: 'iron-smith',
    method: 'iron-se-varrock-smelt-lumbridge-kiteshield',
    description: 'SE Varrock iron -> Lumbridge furnace -> Varrock West anvil + bank',
    requires: {
        'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5,
        // Below 24 no smith phase applies and bars pile up at the anvil.
        'Smithing 24+': v => v.level('Smithing') >= 24,
    },
    phases: [
        bankAt(
            'bank-products',
            place('bank:varrock-west-bank').area(5),
            { keep },
            v => v.inv(products) > 0 && v.inv('Iron bar') < 3 && v.inv('Iron ore') === 0,
        ),
        phase(
            smithing,
            { mode: 'smith', bar: 'iron', product: 'kiteshield', area: anvil },
            { name: 'smith-kite', when: v => v.inv('Iron bar') >= 3 && v.level('Smithing') >= 27 && !far(v, anvil, 8) },
        ),
        phase(
            smithing,
            { mode: 'smith', bar: 'iron', product: 'battleaxe', area: anvil },
            {
                name: 'smith-axe',
                when: v =>
                    v.inv('Iron bar') >= 3 &&
                    v.level('Smithing') >= 25 &&
                    v.level('Smithing') < 27 &&
                    !far(v, anvil, 8),
            },
        ),
        phase(
            smithing,
            { mode: 'smith', bar: 'iron', product: 'warhammer', area: anvil },
            {
                name: 'smith-hammer',
                when: v =>
                    v.inv('Iron bar') >= 3 &&
                    v.level('Smithing') >= 24 &&
                    v.level('Smithing') < 25 &&
                    !far(v, anvil, 8),
            },
        ),
        walk(
            'to-anvil',
            { x: 3188, z: 3425 },
            v => (v.inv('Iron bar') >= 3 || v.inv(products) > 0) && v.inv('Iron ore') === 0 && far(v, anvil, 8),
            undefined,
            {
                tolerance: 3,
                waypoints: [
                    { x: 3200, z: 3300 },
                    { x: 3180, z: 3350 },
                ],
            },
        ),
        phase(
            smithing,
            { mode: 'smelt', bar: 'iron', area: furnace },
            { name: 'smelt', when: v => v.inv('Iron ore') > 0 },
        ),
        walk(
            'to-mine',
            { x: 3286, z: 3368 },
            v => v.inv('Iron ore') === 0 && v.inv('Iron bar') < 3 && far(v, mine, 12),
            undefined,
            { tolerance: 4, waypoints: [{ x: 3260, z: 3400 }] },
        ),
        phase(
            mining,
            { rock: 'iron', onFull: 'stop', area: mine },
            { name: 'mine', when: v => v.inv('Iron ore') === 0 && v.inv('Iron bar') < 3 && !far(v, mine, 12) },
        ),
    ],
});
