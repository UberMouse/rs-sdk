// Superheat smithing loop B at Varrock West (banked ore): Varrock West bank -> superheat the ore at the bank (worn Staff of
// fire, nature runes) -> iron platebodies at the Varrock West anvil (3187,3424), 12 tiles away -> bank. 25 ore = 25 bars =
// 5 platebodies, made in one Make 5 batch. Needs Magic 43, Smithing 33+, a hammer, a Staff of fire worn, ore + nature runes
// banked. Never carries coal. Measured 2026-12-21 (Smithing 87, Magic 66): a 25-cast cycle is 75 cast + 28 smith + 11 walk
// + 23 bank = 137 ticks (400 ms ticks), 1.54M Smithing and 2.18M Magic XP/h.
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, upTo, walk, wear } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import smithing from '@conductor/tasks/smithing';
import spellItems from '@conductor/tasks/spell-items';

/** More natures than a leg holds, so `upTo` takes the whole banked stack. */
const NATURES = 2000;
const anvil = place('anvil:varrock', { near: { x: 3187, z: 3424 } }).area(5);
const westBank = place('bank:varrock-west-bank').area(3);
/** Bars to forge: five make a platebody, and at Smithing 99 the Magic leg only casts (the bars are banked). */
const smiths = (v: PlanView) => v.inv('Iron bar') >= 5 && v.level('Smithing') < 99;
const far = (v: PlanView, c: { x: number; z: number }, r: number) => !nearSpot(v, c, r);

export default definePlan({
    name: 'superheat-banked-west',
    method: 'superheat-iron-varrock-west-platebody',
    description: 'Banked iron ore: superheat at Varrock West bank, smith platebodies at the Varrock West anvil, bank',
    bankNeeds: [
        { item: 'Nature rune', count: 30 },
        { item: 'Iron ore', count: 25 },
    ],
    kit: [
        { item: 'Hammer', count: 1 },
        { item: 'Staff of fire', count: 1 },
    ],
    until: v => v.level('Magic') >= 99 && v.level('Smithing') >= 99,
    requires: { 'Magic 43+': v => v.level('Magic') >= 43, ...levelAtLeast('Smithing', 33) },
    phases: [
        // The runes of the Magic leg left the Staff of air worn: the kit brings the Staff of fire, this wields it.
        wear('wield-fire', ['Staff of fire'], v => v.inv('Staff of fire') > 0),
        phase(
            smithing,
            { mode: 'smith', bar: 'iron', product: 'platebody', quantity: 5, area: anvil },
            { name: 'smith', when: v => smiths(v) && v.inv('Hammer') > 0 && !far(v, anvil, 8) },
        ),
        walk('to-anvil', { x: 3187, z: 3425 }, v => smiths(v) && far(v, anvil, 8), undefined, {
            tolerance: 3,
        }),
        phase(
            spellItems,
            { spell: 'superheat', item: '^iron ore$' },
            { name: 'cast', when: v => v.inv('Iron ore') > 0 && v.inv('Nature rune') > 0 },
        ),
        bankAt(
            'bank',
            westBank,
            {
                // The natures stay in the pack (one stack slot): the first visit takes the whole banked stack and later
                // ones skip the entry (an `upTo` with none banked), so a cycle is one deposit and one withdraw.
                keep: ['Hammer', 'Nature rune'],
                take: [upTo('Nature rune', NATURES), { item: 'Iron ore', count: 25 }],
            },
            // Also with ore held and the natures banked (the state an ore leg can leave): deposit it, take both.
            v => (v.inv('Iron ore') === 0 || (v.inv('Nature rune') === 0 && v.bank('Nature rune') !== 0)) && !smiths(v),
        ),
    ],
});
