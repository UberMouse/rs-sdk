// The weapon of the early quests: a Mithril scimitar (1,040 gp) from Zeke in Al Kharid, worn. The account has no armour to
// go with it: its Defence is 1 until Slayer. Merlin's Crystal replaces it with Excalibur.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, upTo } from '@conductor/plans/lib/phases';
import { EARLY_SCIMITARS } from '@conductor/plans/lib/named';
import items from '@conductor/tasks/items';
import shop from '@conductor/tasks/shop';

const PRICE = 1_100;
const held = (v: PlanView) => EARLY_SCIMITARS.filter(s => v.inv(s) > 0);
/** The Mithril one, and with none on the shelf the next best, down to an Iron one, which is waited for. */
const asked = (v: PlanView) => Math.min(v.runs('buy'), EARLY_SCIMITARS.length - 1);

export default definePlan({
    name: 'mithril-scimitar',
    description: 'Buy a Mithril scimitar from Zeke (Al Kharid) and wear it',
    requires: { 'Attack 20+': v => v.level('Attack') >= 20 },
    bankNeeds: [{ item: 'Coins', count: PRICE }],
    needsUnless: v => held(v).length > 0,
    until: v => EARLY_SCIMITARS.some(s => v.worn(s) > 0),
    phases: [
        phase(items, v => ({ equip: held(v).slice(0, 1) }), { name: 'wear', when: v => held(v).length > 0 }),
        // the shop asks for a free slot
        bankAt(
            'bank',
            place('bank:al-kharid-bank').area(3),
            { keep: ['Coins'], take: [upTo('Coins', PRICE)] },
            v => v.full || v.inv('Coins') < PRICE,
        ),
        phase(
            shop,
            v => ({
                npc: 'Zeke',
                at: { x: 3288, z: 3190 },
                buy: [{ item: EARLY_SCIMITARS[asked(v)]!, count: 1, maxUnitPrice: PRICE }],
                ...(asked(v) < EARLY_SCIMITARS.length - 1 && { patience: 0 }),
            }),
            {
                name: 'buy',
                when: v => v.inv('Coins') >= PRICE,
                obtains: [...EARLY_SCIMITARS],
                // the same phase asks for the next one
                onFail: 'retry',
                maxFails: EARLY_SCIMITARS.length + 1,
            },
        ),
    ],
});
