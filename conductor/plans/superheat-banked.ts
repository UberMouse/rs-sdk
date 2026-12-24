// Superheat smithing loop B (banked ore): Varrock East bank -> superheat the ore at the bank (worn Staff of fire,
// nature runes) -> iron platebodies at the Varrock East anvil (3247,3404) -> bank. 25 ore = 25 bars = 5 platebodies.
// Needs Magic 43, Smithing 33+, a hammer, a Staff of fire worn, ore + nature runes banked. Never carries coal.
import { definePlan, levelAtLeast } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { BANKED, castIron, fetchOre, forge, magic43 } from '@conductor/plans/lib/superheat';

const anvil = place('anvil:varrock', { near: { x: 3247, z: 3404 } }).area(5);

export default definePlan({
    name: 'superheat-banked',
    method: 'superheat-iron-varrock-east-platebody',
    description: 'Banked iron ore: superheat at Varrock East bank, smith platebodies at the SE anvil, bank',
    bankNeeds: BANKED,
    requires: { ...magic43, ...levelAtLeast('Smithing', 33) },
    phases: [
        ...forge(anvil, { x: 3247, z: 3406 }, { quantity: 5 }),
        castIron,
        fetchOre(place('bank:varrock-east-bank').area(3)),
    ],
});
