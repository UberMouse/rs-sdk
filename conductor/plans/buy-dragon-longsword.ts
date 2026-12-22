// Withdraw staff + 100k + a cut Diamond (the Zanaris door man's fee, one a visit) + mithril, wear staff, buy the Dragon
// longsword from Jakut, wield it, bank staff.
import { MELEE_PATTERN, MELEE_WEAPON } from '@conductor/plans/lib/ironman';
import { definePlan, type PlanView } from '@conductor/lib/plan';
import { at, bankAt, buy, locOp, tile, upTo, walk, wear } from '@conductor/plans/lib/phases';
import { pz, wears } from '@conductor/plans/lib/view';

const wornStaff = (v: PlanView) => wears(v, /^dramen staff$/i);
const wornDL = (v: PlanView) => wears(v, new RegExp(MELEE_PATTERN, 'i'));

export default definePlan({
    name: 'buy-dragon-longsword',
    description: `Buy and wield a ${MELEE_WEAPON.name} at Jakut, Zanaris.`,
    // Jakut asks 100,000 gp and the door man a cut Diamond: the bank and pack must hold them until the sword is bought.
    // The Dramen staff (Lost City) opens the way to Jakut.
    bankNeeds: [{ item: 'Coins', count: MELEE_WEAPON.price }, { item: 'Diamond' }, { item: 'Dramen staff' }],
    // past the door (underground) the Diamond is already paid
    needsUnless: v => v.inv(MELEE_WEAPON.name) > 0 || wornDL(v) || pz(v) > 9000,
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
            v => wornDL(v) && v.inv(MELEE_WEAPON.name) === 0 && v.inv('Dramen staff') > 0,
            { maxFails: 2 },
        ),
        wear('wield-dl', [MELEE_WEAPON.name], v => v.inv(MELEE_WEAPON.name) > 0, { maxFails: 2 }),
        walk(
            'to-zanaris',
            { x: 3212, z: 9551 },
            v =>
                pz(v) < 9000 &&
                wornStaff(v) &&
                v.inv('Coins') >= MELEE_WEAPON.price &&
                v.inv('Diamond') > 0 &&
                !wornDL(v),
            { maxFails: 2 },
            { tolerance: 3 },
        ),
        locOp(
            'pay-door',
            '^Sturdy door$',
            '^Open$',
            at(3236, 9558),
            v =>
                pz(v) > 9000 &&
                v.inv('Diamond') > 0 &&
                wornStaff(v) &&
                v.inv('Coins') >= MELEE_WEAPON.price &&
                !wornDL(v),
            { maxFails: 3 },
            { tile: tile(3238, 9558), choices: ['Okay'] },
        ),
        buy(
            'buy',
            'Jakut',
            { x: 3252, z: 9572 },
            [{ item: MELEE_WEAPON.name, count: 1, maxUnitPrice: MELEE_WEAPON.price }],
            v =>
                v.inv('Diamond') === 0 &&
                pz(v) > 9000 &&
                wornStaff(v) &&
                v.inv('Coins') >= MELEE_WEAPON.price &&
                !wornDL(v),
            { maxFails: 2, obtains: [MELEE_WEAPON.name] },
        ),
        wear(
            'wear-staff',
            ['Dramen staff'],
            v => v.inv('Dramen staff') > 0 && v.inv('Coins') >= MELEE_WEAPON.price && !wornDL(v),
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
                    { item: 'Coins', count: MELEE_WEAPON.price },
                    upTo('Diamond', 1),
                    upTo('Mithril platebody', 1),
                    upTo('Mithril platelegs', 1),
                ],
            },
            v =>
                !wornDL(v) &&
                v.inv(MELEE_WEAPON.name) === 0 &&
                ((v.inv('Dramen staff') === 0 && !wornStaff(v)) ||
                    (pz(v) < 9000 && (v.inv('Coins') < MELEE_WEAPON.price || v.inv('Diamond') === 0))),
            { maxFails: 2 },
        ),
    ],
});
