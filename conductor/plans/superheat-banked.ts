// Superheat smithing loop B (banked ore): Varrock East bank -> superheat the ore at the bank (worn Staff of fire,
// nature runes) -> iron platebodies at the Varrock East anvil (3247,3404) -> bank. 25 ore = 25 bars = 5 platebodies.
// Needs Magic 43, Smithing 33+, a hammer, a Staff of fire worn, ore + nature runes banked. Never carries coal.
import { definePlan, levelAtLeast, type Phase, type Predicate } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, upTo } from '@conductor/plans/lib/phases';
import { type Area, barsHeld, castIron, forge, magic43 } from '@conductor/plans/lib/superheat';

/** What the banked-ore plans want in the bank. */
export const BANKED = [
    { item: 'Nature rune', count: 30 },
    { item: 'Iron ore', count: 25 },
];
/** More natures than a leg holds, so `upTo` takes the whole banked stack. */
const NATURES = 2000;
/** Banks the platebodies and takes the next 25 ore, unless `forges` still holds. */
export const fetchOre = (area: Area, forges: Predicate = barsHeld): Phase =>
    bankAt(
        'bank',
        area,
        {
            // The natures stay in the pack (one stack slot): the first visit takes the whole banked stack and later ones
            // skip the entry (an `upTo` with none banked), so a cycle is one deposit and one withdraw.
            keep: ['Hammer', 'Nature rune'],
            take: [upTo('Nature rune', NATURES), { item: 'Iron ore', count: 25 }],
        },
        // Also with ore held and the natures banked (the state an ore leg can leave): deposit it, take both.
        v => (v.inv('Iron ore') === 0 || (v.inv('Nature rune') === 0 && v.bank('Nature rune') !== 0)) && !forges(v),
    );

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
