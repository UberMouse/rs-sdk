// Superheat smithing loop A (mine and superheat): mine 25 iron at the SE Varrock mine, superheat it there
// (worn Staff of fire, nature runes), walk to the SE anvil (3247,3404), smith iron platebodies (5 bars each),
// bank at Varrock East and go back. Never carries coal.
import { definePlan } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt } from '@conductor/plans/lib/phases';
import { barsHeld, castIron, forge, magic43, mineIron, PICK } from '@conductor/plans/lib/superheat';

const anvil = place('anvil:varrock', { near: { x: 3247, z: 3404 } }).area(5);

export default definePlan({
    name: 'superheat-mine',
    method: 'iron-se-varrock-superheat-platebody-bank',
    description: 'Mine iron at SE Varrock, superheat at the mine, smith platebodies at the SE anvil, bank East',
    bankNeeds: [{ item: 'Nature rune', count: 30 }],
    requires: magic43,
    phases: [
        ...forge(anvil, { x: 3247, z: 3406 }, {}, barsHeld, [{ x: 3265, z: 3385 }]),
        castIron,
        bankAt(
            'bank',
            place('bank:varrock-east-bank').area(3),
            { keep: ['Hammer', PICK], take: [{ item: 'Nature rune', count: 30 }] },
            v => v.inv('Iron ore') === 0 && !barsHeld(v) && (v.inv(/platebody$/i) > 0 || v.inv('Nature rune') < 25),
        ),
        ...mineIron({ x: 3285, z: 3365, radius: 10 }, { x: 3286, z: 3368 }, 12, { waypoints: [{ x: 3260, z: 3400 }] }),
    ],
});
