// Superheat smithing loop A (mine and superheat): mine 25 iron at the SE Varrock mine, superheat it there
// (worn Staff of fire, nature runes), walk to the SE anvil (3247,3404), smith iron platebodies (5 bars each),
// bank at Varrock East and go back. Never carries coal.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import mining from '@conductor/tasks/mining';
import smithing from '@conductor/tasks/smithing';
import spellItems from '@conductor/tasks/spell-items';

const anvil = place('anvil:varrock', { near: { x: 3247, z: 3404 } }).area(5);
const eastBank = place('bank:varrock-east-bank').area(3);
const mine = { x: 3285, z: 3365, radius: 10 };
const pick = 'Adamant pickaxe';
const far = (v: PlanView, c: { x: number; z: number }, r: number) => !nearSpot(v, c, r);

export default definePlan({
    name: 'superheat-mine',
    method: 'iron-se-varrock-superheat-platebody-bank',
    description: 'Mine iron at SE Varrock, superheat at the mine, smith platebodies at the SE anvil, bank East',
    bankNeeds: [{ item: 'Nature rune', count: 30 }],
    requires: { 'Magic 43+': v => v.level('Magic') >= 43 },
    phases: [
        phase(
            smithing,
            { mode: 'smith', bar: 'iron', product: 'platebody', area: anvil },
            { name: 'smith', when: v => v.inv('Iron bar') >= 5 && v.inv('Hammer') > 0 && !far(v, anvil, 8) },
        ),
        walk('to-anvil', { x: 3247, z: 3406 }, v => v.inv('Iron bar') >= 5 && far(v, anvil, 8), undefined, {
            tolerance: 3,
            waypoints: [{ x: 3265, z: 3385 }],
        }),
        phase(
            spellItems,
            { spell: 'superheat', item: '^iron ore$' },
            { name: 'cast', when: v => v.inv('Iron ore') > 0 && v.inv('Nature rune') > 0 },
        ),
        bankAt(
            'bank',
            eastBank,
            { keep: ['Hammer', pick], take: [{ item: 'Nature rune', count: 30 }] },
            v =>
                v.inv('Iron ore') === 0 &&
                v.inv('Iron bar') < 5 &&
                (v.inv(/platebody$/i) > 0 || v.inv('Nature rune') < 25),
        ),
        walk(
            'to-mine',
            { x: 3286, z: 3368 },
            v => v.inv(pick) > 0 && v.inv('Iron ore') === 0 && far(v, mine, 12),
            undefined,
            { tolerance: 4, waypoints: [{ x: 3260, z: 3400 }] },
        ),
        phase(
            mining,
            { rock: 'iron', onFull: 'stop', area: mine },
            { name: 'mine', when: v => v.inv(pick) > 0 && v.inv('Iron ore') === 0 && !far(v, mine, 12) },
        ),
    ],
});
