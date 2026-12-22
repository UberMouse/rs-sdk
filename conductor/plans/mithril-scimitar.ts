// The weapon of the early quests: a Mithril scimitar (1,040 gp) from Zeke in Al Kharid, worn. The account has no armour to
// go with it: its Defence is 1 until Slayer. Merlin's Crystal replaces it with Excalibur.
import { definePlan } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, buy, upTo, wear } from '@conductor/plans/lib/phases';

const SCIMITAR = 'Mithril scimitar';
const PRICE = 1_100;

export default definePlan({
    name: 'mithril-scimitar',
    description: 'Buy a Mithril scimitar from Zeke (Al Kharid) and wear it',
    requires: { 'Attack 20+': v => v.level('Attack') >= 20 },
    bankNeeds: [{ item: 'Coins', count: PRICE }],
    needsUnless: v => v.inv(SCIMITAR) > 0,
    until: v => v.worn(SCIMITAR) > 0,
    phases: [
        wear('wear', [SCIMITAR], v => v.inv(SCIMITAR) > 0),
        // the shop asks for a free slot
        bankAt(
            'bank',
            place('bank:al-kharid-bank').area(3),
            { keep: ['Coins'], take: [upTo('Coins', PRICE)] },
            v => v.full || v.inv('Coins') < PRICE,
        ),
        buy(
            'buy',
            'Zeke',
            { x: 3288, z: 3190 },
            [{ item: SCIMITAR, count: 1, maxUnitPrice: PRICE }],
            v => v.inv('Coins') >= PRICE,
            { obtains: [SCIMITAR], maxFails: 3 },
        ),
    ],
});
