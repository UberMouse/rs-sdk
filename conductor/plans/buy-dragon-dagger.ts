// Withdraw staff + coins + a cut Diamond (the Zanaris door man's fee, one a visit) + mithril, wear staff, buy the Dragon
// dagger from Jakut, wield it, bank staff.
import { definePlan, type PlanView } from '@conductor/lib/plan';
import { MELEE_WEAPON } from '@conductor/plans/lib/ironman';
import { at, bankAt, buy, locOp, tile, upTo, walk, wear } from '@conductor/plans/lib/phases';
import { pz, wears } from '@conductor/plans/lib/view';

const wornStaff = (v: PlanView) => wears(v, /^dramen staff$/i);
const { name: DAGGER, price: PRICE } = MELEE_WEAPON;
const wornDagger = (v: PlanView) => v.worn(DAGGER) > 0;

export default definePlan({
    name: 'buy-dragon-dagger',
    description: 'Buy and wield a Dragon dagger at Jakut, Zanaris.',
    // Jakut asks 30,000 gp and the door man a cut Diamond: the bank and pack must hold them until the dagger is bought.
    // The Dramen staff (Lost City) opens the way to Jakut.
    bankNeeds: [{ item: 'Coins', count: PRICE }, { item: 'Diamond' }, { item: 'Dramen staff' }],
    // past the door (underground) the Diamond is already paid
    needsUnless: v => v.inv(DAGGER) > 0 || wornDagger(v) || pz(v) > 9000,
    until: v => v.runs('bank-end') > 0,
    phases: [
        // The Mithril armour is worn when the bank has it; the errand does without.
        wear('wear-armour', ['Mithril platebody', 'Mithril platelegs'], v => v.inv('Mithril platebody') > 0, {
            maxFails: 2,
            optionalItems: ['Mithril platebody', 'Mithril platelegs'],
        }),
        bankAt(
            'bank-end',
            { x: 3153, z: 9578, radius: 4 },
            { keep: [] },
            v => wornDagger(v) && v.inv(DAGGER) === 0 && v.inv('Dramen staff') > 0,
            { maxFails: 2 },
        ),
        wear('wield-dagger', [DAGGER], v => v.inv(DAGGER) > 0, { maxFails: 2 }),
        walk(
            'to-zanaris',
            { x: 3212, z: 9551 },
            v => pz(v) < 9000 && wornStaff(v) && v.inv('Coins') >= PRICE && v.inv('Diamond') > 0 && !wornDagger(v),
            { maxFails: 2 },
            { tolerance: 3 },
        ),
        locOp(
            'pay-door',
            '^Sturdy door$',
            '^Open$',
            at(3236, 9558),
            v => pz(v) > 9000 && v.inv('Diamond') > 0 && wornStaff(v) && v.inv('Coins') >= PRICE && !wornDagger(v),
            { maxFails: 3 },
            { tile: tile(3238, 9558), choices: ['Okay'] },
        ),
        buy(
            'buy',
            'Jakut',
            { x: 3252, z: 9572 },
            [{ item: DAGGER, count: 1, maxUnitPrice: PRICE }],
            v => v.inv('Diamond') === 0 && pz(v) > 9000 && wornStaff(v) && v.inv('Coins') >= PRICE && !wornDagger(v),
            { maxFails: 2, obtains: [DAGGER] },
        ),
        wear(
            'wear-staff',
            ['Dramen staff'],
            v => v.inv('Dramen staff') > 0 && v.inv('Coins') >= PRICE && !wornDagger(v),
            {
                maxFails: 2,
            },
        ),
        bankAt(
            'bank-kit',
            { x: 2657, z: 3285, radius: 4 },
            {
                keep: [],
                take: [
                    upTo('Dramen staff', 1),
                    { item: 'Coins', count: PRICE },
                    upTo('Diamond', 1),
                    upTo('Mithril platebody', 1),
                    upTo('Mithril platelegs', 1),
                ],
            },
            v =>
                !wornDagger(v) &&
                v.inv(DAGGER) === 0 &&
                ((v.inv('Dramen staff') === 0 && !wornStaff(v)) ||
                    (pz(v) < 9000 && (v.inv('Coins') < PRICE || v.inv('Diamond') === 0))),
            { maxFails: 2 },
        ),
    ],
});
