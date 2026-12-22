// High-alch the banked iron platebodies (336 coins each) with the banked nature runes and a worn Staff of fire, at
// Varrock West: what the superheat leg forged pays for the Runecraft law runes.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, upTo, wear } from '@conductor/plans/lib/phases';
import { owned } from '@conductor/plans/lib/ironman';
import spellItems from '@conductor/tasks/spell-items';

const PLATE = 'Iron platebody';
const NATURE = 'Nature rune';
const STAFF = 'Staff of fire';
/** Platebodies and natures left, either of which ends the plan. */
const left = (v: PlanView) => (owned(v, PLATE) === 0 || owned(v, NATURE) === 0 ? 0 : owned(v, PLATE));

export default definePlan({
    name: 'alch-platebodies',
    description: 'High-alch the banked iron platebodies for coins, until none or no nature rune is left',
    rateSkill: 'Magic',
    requires: { 'Magic 55+': v => v.level('Magic') >= 55 },
    kit: [{ item: STAFF }],
    until: v => v.bank('Coins') !== undefined && left(v) === 0,
    progress: v => `${v.coins}|${v.inv(PLATE)}`,
    phases: [
        wear('wield-fire', [STAFF], v => v.inv(STAFF) > 0),
        phase(
            spellItems,
            { spell: 'high-alchemy', item: `^${PLATE}$` },
            { name: 'alch', when: v => v.inv(PLATE) > 0 && v.inv(NATURE) > 0, optionalItems: [NATURE] },
        ),
        bankAt(
            'bank',
            place('bank:varrock-west-bank').area(5),
            { keep: ['Coins', NATURE], take: [upTo(NATURE, 2000), upTo(PLATE, 26)] },
            v => v.bank('Coins') === undefined || v.inv(PLATE) === 0 || v.inv(NATURE) === 0,
        ),
    ],
});
