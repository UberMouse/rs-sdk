// The weapon of the early quests: a Mithril scimitar (1,040 gp) from Zeke in Al Kharid, worn. The account has no armour to
// go with it: its Defence is 1 until Slayer. Merlin's Crystal replaces it with Excalibur.
import { definePlan } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, buy, upTo, wear } from '@conductor/plans/lib/phases';
import { MITHRIL_SCIMITAR } from '@conductor/plans/lib/named';

const PRICE = 1_100;

export default definePlan({
    name: 'mithril-scimitar',
    description: 'Buy a Mithril scimitar from Zeke (Al Kharid) and wear it',
    requires: { 'Attack 20+': v => v.level('Attack') >= 20 },
    bankNeeds: [{ item: 'Coins', count: PRICE }],
    needsUnless: v => v.inv(MITHRIL_SCIMITAR) > 0,
    until: v => v.worn(MITHRIL_SCIMITAR) > 0,
    phases: [
        wear('wear', [MITHRIL_SCIMITAR], v => v.inv(MITHRIL_SCIMITAR) > 0),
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
            [{ item: MITHRIL_SCIMITAR, count: 1, maxUnitPrice: PRICE }],
            v => v.inv('Coins') >= PRICE,
            { obtains: [MITHRIL_SCIMITAR], maxFails: 3 },
        ),
    ],
});
