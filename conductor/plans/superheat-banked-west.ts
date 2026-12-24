// Superheat smithing loop B at Varrock West (banked ore): Varrock West bank -> superheat the ore at the bank (worn Staff of
// fire, nature runes) -> iron platebodies at the Varrock West anvil (3187,3424), 12 tiles away -> bank. 25 ore = 25 bars =
// 5 platebodies, made in one Make 5 batch. Needs Magic 43, Smithing 33+, a hammer, a Staff of fire worn, ore + nature runes
// banked. Never carries coal. Measured 2026-12-21 (Smithing 87, Magic 66): a 25-cast cycle is 75 cast + 28 smith + 11 walk
// + 23 bank = 137 ticks (400 ms ticks), 1.54M Smithing and 2.18M Magic XP/h.
import { definePlan, levelAtLeast, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { wear } from '@conductor/plans/lib/phases';
import { barsHeld, castIron, forge, magic43 } from '@conductor/plans/lib/superheat';
import { BANKED, fetchOre } from '@conductor/plans/superheat-banked';

const anvil = place('anvil:varrock', { near: { x: 3187, z: 3424 } }).area(5);
/** Bars to forge: at Smithing 99 the Magic leg only casts, and the bars are banked. */
const smiths = (v: PlanView) => barsHeld(v) && v.level('Smithing') < 99;

export default definePlan({
    name: 'superheat-banked-west',
    method: 'superheat-iron-varrock-west-platebody',
    description: 'Banked iron ore: superheat at Varrock West bank, smith platebodies at the Varrock West anvil, bank',
    bankNeeds: BANKED,
    kit: [
        { item: 'Hammer', count: 1 },
        { item: 'Staff of fire', count: 1 },
    ],
    until: v => v.level('Magic') >= 99 && v.level('Smithing') >= 99,
    requires: { ...magic43, ...levelAtLeast('Smithing', 33) },
    phases: [
        // The runes of the Magic leg left the Staff of air worn: the kit brings the Staff of fire, this wields it.
        wear('wield-fire', ['Staff of fire'], v => v.inv('Staff of fire') > 0),
        ...forge(anvil, { x: 3187, z: 3425 }, { quantity: 5 }, smiths),
        castIron,
        fetchOre(place('bank:varrock-west-bank').area(3), smiths),
    ],
});
