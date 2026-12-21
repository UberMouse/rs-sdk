// Superheat smithing loop B (banked ore): Varrock East bank -> superheat the ore at the bank (worn Staff of fire,
// nature runes) -> iron platebodies at the Varrock East anvil (3247,3404) -> bank. 25 ore = 25 bars = 5 platebodies.
// Needs Magic 43, Smithing 18+, a hammer, a Staff of fire worn, ore + nature runes banked. Never carries coal.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import smithing from '@conductor/tasks/smithing';
import spellItems from '@conductor/tasks/spell-items';

const anvil = place('anvil:varrock', { near: { x: 3247, z: 3404 } }).area(5);
const eastBank = place('bank:varrock-east-bank').area(3);
const far = (v: PlanView, c: { x: number; z: number }, r: number) => !nearSpot(v, c, r);

export default definePlan({
    name: 'superheat-banked',
    method: 'superheat-iron-varrock-east-platebody',
    description: 'Banked iron ore: superheat at Varrock East bank, smith platebodies at the SE anvil, bank',
    bankNeeds: [
        { item: 'Nature rune', count: 30 },
        { item: 'Iron ore', count: 25 },
    ],
    requires: { 'Magic 43+': v => v.level('Magic') >= 43 },
    phases: [
        phase(
            smithing,
            { mode: 'smith', bar: 'iron', product: 'platebody', area: anvil },
            { name: 'smith', when: v => v.inv('Iron bar') >= 5 && v.inv('Hammer') > 0 && !far(v, anvil, 8) },
        ),
        walk('to-anvil', { x: 3247, z: 3406 }, v => v.inv('Iron bar') >= 5 && far(v, anvil, 8), undefined, {
            tolerance: 3,
        }),
        phase(
            spellItems,
            { spell: 'superheat', item: '^iron ore$' },
            { name: 'cast', when: v => v.inv('Iron ore') > 0 && v.inv('Nature rune') > 0 },
        ),
        bankAt(
            'bank',
            eastBank,
            {
                keep: ['Hammer'],
                take: [
                    { item: 'Nature rune', count: 30 },
                    { item: 'Iron ore', count: 25 },
                ],
            },
            v => v.inv('Iron ore') === 0 && v.inv('Iron bar') < 5,
        ),
    ],
});
