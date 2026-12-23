// Withdraw coins + a cut Diamond (the Zanaris door man's fee, one a visit) + mithril, buy the Dragon dagger from Jakut and
// wield it. It starts in Zanaris, where Lost City leaves the bot with the Dramen staff worn and all else banked: the bank
// there is on the near side of the door. Elsewhere (a death, a restart) it banks where it is and brings the staff.
// Ranged-prep's bow and arrows come along, so that it goes to the chickens from here.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { inZanaris } from '@conductor/lib/slayer/rules';
import { MELEE_WEAPON } from '@conductor/plans/lib/ironman';
import { STARTER_ARROWS } from '@conductor/plans/ranged-prep';
import { IRON_ARROW, STARTER_BOW } from '@conductor/plans/lib/named';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';
import { armourFor, inUse } from '@conductor/plans/lib/weapon';
import { at, buy, locOp, tile, upTo, walk, wear, SCARCE } from '@conductor/plans/lib/phases';
import { px, wears } from '@conductor/plans/lib/view';

const wornStaff = (v: PlanView) => wears(v, /^dramen staff$/i);
const { name: DAGGER, price: PRICE, coins: PURSE } = MELEE_WEAPON;
/** Where the door man leaves a bot that has paid. */
const DOOR = tile(3238, 9558);
/** Behind the Sturdy door, which has no way to the bank but out: the Diamond is paid. */
const pastDoor = (v: PlanView) => inZanaris(v) && px(v) >= DOOR.x;
const ZANARIS_BANK = { x: 3153, z: 9578, radius: 4 };
/** The ghasts come next (part 5), and their leg takes the helmet. */
const ARMOUR = armourFor('ghast_vis', ['body', 'legs']);
const toPutOn = (v: PlanView) => ARMOUR.filter(a => !inUse(a)(v));
const wornDagger = (v: PlanView) => v.worn(DAGGER) > 0;

export default definePlan({
    name: 'buy-dragon-dagger',
    description: 'Buy and wield a Dragon dagger at Jakut, Zanaris.',
    // Jakut asks 30,000 gp, or 30,300 for the last on his shelf, and the door man a cut Diamond: the bank and pack must hold them until the dagger is bought.
    // The Dramen staff (Lost City) opens the way to Jakut.
    bankNeeds: [{ item: 'Coins', count: PURSE }, { item: 'Diamond' }, { item: 'Dramen staff' }],
    // past the door the Diamond is already paid
    needsUnless: v => v.inv(DAGGER) > 0 || wornDagger(v) || (pastDoor(v) && v.inv('Coins') >= PRICE),
    until: wornDagger,
    phases: [
        // Worn when the bank has it; the errand does without.
        phase(items, v => ({ equip: toPutOn(v) }), {
            name: 'wear-armour',
            when: v => toPutOn(v).length > 0,
            onFail: 'retry',
            maxFails: 2,
        }),
        wear('wield-dagger', [DAGGER], v => v.inv(DAGGER) > 0, { onFail: 'retry', maxFails: 2 }),
        walk(
            'to-zanaris',
            { x: 3212, z: 9551 },
            v => !inZanaris(v) && wornStaff(v) && v.inv('Coins') >= PURSE && v.inv('Diamond') > 0 && !wornDagger(v),
            { onFail: 'retry', maxFails: 2 },
            { tolerance: 3 },
        ),
        locOp(
            'pay-door',
            '^Sturdy door$',
            '^Open$',
            at(3236, 9558),
            // With one Diamond only: a try that failed with it still held has not paid, so the next cannot pay twice.
            v =>
                inZanaris(v) &&
                !pastDoor(v) &&
                v.inv('Diamond') === 1 &&
                wornStaff(v) &&
                v.inv('Coins') >= PURSE &&
                !wornDagger(v),
            { onFail: 'retry', maxFails: 3 },
            { tile: DOOR, choices: ['Okay'] },
        ),
        buy(
            'buy',
            'Jakut',
            { x: 3252, z: 9572 },
            [{ item: DAGGER, count: 1, maxUnitPrice: PRICE }],
            v => pastDoor(v) && wornStaff(v) && v.inv('Coins') >= PRICE && !wornDagger(v),
            // the way in costs a Diamond
            { onFail: 'retry', maxFails: 3, obtains: [DAGGER] },
            SCARCE,
        ),
        wear(
            'wear-staff',
            ['Dramen staff'],
            v => v.inv('Dramen staff') > 0 && !wornStaff(v) && v.inv('Coins') >= PRICE && !wornDagger(v),
            {
                onFail: 'retry',
                maxFails: 2,
            },
        ),
        phase(
            bank,
            v => ({
                ...(inZanaris(v) && { area: ZANARIS_BANK }),
                depositAllExcept: [],
                withdraw: [
                    // a worn one stays on
                    ...(wornStaff(v) ? [] : [upTo('Dramen staff', 1)]),
                    { item: 'Coins', count: PURSE },
                    upTo('Diamond', 1),
                    ...ARMOUR,
                    ...(v.level('Ranged') < 40 ? [upTo(STARTER_BOW, 1), upTo(IRON_ARROW, STARTER_ARROWS)] : []),
                ],
            }),
            {
                name: 'bank-kit',
                obtains: ['Coins', 'Diamond', 'Dramen staff'],
                when: v =>
                    !wornDagger(v) &&
                    v.inv(DAGGER) === 0 &&
                    (v.inv('Coins') < (pastDoor(v) ? PRICE : PURSE) ||
                        // paid and not let through: the plan ends rather than pay again
                        (!pastDoor(v) && v.inv('Diamond') !== 1 && v.last?.phase !== 'pay-door') ||
                        (!inZanaris(v) && v.inv('Dramen staff') === 0 && !wornStaff(v))),
                onFail: 'retry',
                maxFails: 2,
            },
        ),
    ],
});
