// Superheat smithing loop A (mine and superheat): mine 25 iron at the SE Varrock mine, superheat it there
// (worn Staff of fire, nature runes), walk to the SE anvil (3247,3404), smith iron platebodies (5 bars each),
// bank at Varrock East and go back. Never carries coal.
import { definePlan, type Phase, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, walk } from '@conductor/plans/lib/phases';
import { type Area, barsHeld, castIron, far, forge, magic43, type Spot } from '@conductor/plans/lib/superheat';
import mining from '@conductor/tasks/mining';

const PICK = 'Adamant pickaxe';
const wants = (v: PlanView) => v.inv(PICK) > 0 && v.inv('Iron ore') === 0;
/** Walks to `stand` in the iron `mine` and mines a pack of ore there. */
export const mineIron = (mine: Area, stand: Spot, reach: number, walkExtra: { waypoints?: Spot[] } = {}): Phase[] => [
    walk('to-mine', stand, v => wants(v) && far(v, mine, reach), undefined, { tolerance: 4, ...walkExtra }),
    phase(
        mining,
        { rock: 'iron', onFull: 'stop', area: mine },
        { name: 'mine', when: v => wants(v) && !far(v, mine, reach) },
    ),
];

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
