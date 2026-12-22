// Fish at the Draynor net spot, cook at the Lumbridge cooking pot (3232,3238), bank the cooked
// fish at Draynor so every fishing trip starts empty. Ends with 20+ cooked fish in the bank.
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, one } from '@conductor/plans/lib/phases';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';

const cooked = /^(shrimps|anchovies)$/i;
const draynorBank = place('bank:draynor-bank').area(3);
const pot = { x: 3232, z: 3238, radius: 5 };

export default definePlan({
    name: 'fish-cook-bank',
    description: 'Draynor net fishing -> pot cooking -> Draynor bank of cooked fish',
    until: v => (v.bank('Shrimps') ?? 0) + (v.bank('Anchovies') ?? 0) >= 25 && v.inv(cooked) === 0,
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    phases: [
        bankAt(
            'get-net',
            draynorBank,
            { keep: ['Small fishing net'], take: one('Small fishing net') },
            v => v.inv('Small fishing net') === 0,
        ),
        bankAt(
            'bank-cooked',
            draynorBank,
            { keep: ['Small fishing net'] },
            v => v.inv(cooked) > 0 && v.inv(/^raw /i) === 0,
        ),
        phase(
            cooking,
            { food: 'Raw anchovies', area: pot, dropBurnt: true },
            { name: 'cook-anchovies', when: v => v.inv('Raw anchovies') > 0, onFail: 'continue' },
        ),
        phase(
            cooking,
            { food: 'Raw shrimps', area: pot, dropBurnt: true },
            { name: 'cook-shrimps', when: v => v.inv('Raw shrimps') > 0 },
        ),
        phase(
            fishing,
            { method: 'net', onFull: 'stop', area: { x: 3086, z: 3227, radius: 2 } },
            {
                leftOut: [
                    { site: 'fishing-spot:draynor-fishing:0', reason: 'dark wizards attack at the northern tiles' },
                ],
            },
        ),
    ],
});
