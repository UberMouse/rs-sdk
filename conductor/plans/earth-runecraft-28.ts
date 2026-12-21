// Earth runecraft with a 28-slot layout: bank everything but the pickaxe and Earth talisman, wield the pickaxe
// (the scimitar goes to the bank), then loop Aubury teleport -> mine essence until full -> portal -> Earth altar.
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, upTo } from '@conductor/plans/lib/phases';
import { inEssenceMine } from '@conductor/lib/runecraft';
import combat from '@conductor/tasks/combat';
import essenceMine from '@conductor/tasks/essence-mine';
import mining from '@conductor/tasks/mining';
import runecraft from '@conductor/tasks/runecraft';

const ESS = /^rune essence$/i;
const PICK = /^adamant pickaxe$/i;
const SCIM = /^(steel|mithril) scimitar$/i;
/** Fewer free slots than this at the start of a trip is junk: the talisman and the runes take about 2 of 28. */
const JUNK_FREE = 20;
const BANK_AREA = place('bank:varrock-east-bank').area(5);
const pickWorn = (v: { state: { equipment: { name: string }[] } }) => v.state.equipment.some(i => PICK.test(i.name));

export default definePlan({
    name: 'earth-runecraft-28',
    method: 'earth-runecraft-aubury-essence',
    rateSkill: 'Runecraft',
    description: 'Earth runecraft loop carrying only the Earth talisman and essence (pickaxe wielded)',
    requires: {
        'Earth talisman or banked': v => v.inv('Earth talisman') > 0 || v.runs('bank-1') === 0,
        'Adamant pickaxe held, worn or banked': v =>
            v.inv(PICK) > 0 || pickWorn(v) || (v.bank('Adamant pickaxe') ?? 0) > 0 || v.runs('bank-1') > 0,
    },
    phases: [
        bankAt(
            'bank-1',
            BANK_AREA,
            {
                keep: ['Adamant pickaxe', 'Earth talisman'],
                take: [upTo('Adamant pickaxe', 1), upTo('Earth talisman', 1)],
            },
            v => v.runs('bank-1') === 0,
        ),
        phase(
            combat,
            {
                target: 'Man',
                area: { x: 3238, z: 3404, radius: 14 },
                skill: 'Strength',
                allowMaxed: true,
                weapon: 'Adamant pickaxe',
            },
            {
                name: 'wield',
                when: v => v.runs('bank-1') > 0 && v.inv(PICK) > 0 && !inEssenceMine(v.state),
                until: pickWorn,
            },
        ),
        bankAt('bank-2', BANK_AREA, { keep: ['Earth talisman'] }, v => v.inv(SCIM) > 0 && !inEssenceMine(v.state)),
        // a pack of junk (a resumed run, drops) shrinks every essence haul: clear it before the mine, never the essence
        bankAt(
            'bank-junk',
            BANK_AREA,
            { keep: ['Earth talisman'] },
            v => pickWorn(v) && v.free < JUNK_FREE && v.inv(ESS) === 0 && !inEssenceMine(v.state),
            { onFail: 'continue' },
        ),
        phase(
            runecraft,
            { altar: 'earth' },
            { name: 'craft-earth', when: v => v.inv(ESS) > 0 && !inEssenceMine(v.state) },
        ),
        phase(essenceMine, { action: 'leave' }, { name: 'leave-mine', when: v => inEssenceMine(v.state) && v.full }),
        phase(mining, { rock: 'essence', onFull: 'stop' }, { name: 'mine-essence', when: v => inEssenceMine(v.state) }),
        phase(
            essenceMine,
            { action: 'enter' },
            {
                name: 'enter-mine',
                when: v =>
                    v.inv(ESS) === 0 && v.inv(SCIM) === 0 && v.inv(PICK) === 0 && v.runs('bank-1') > 0 && pickWorn(v),
            },
        ),
    ],
});
