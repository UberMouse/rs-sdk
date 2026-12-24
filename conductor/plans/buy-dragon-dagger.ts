// Withdraw coins + a cut Diamond (the Zanaris door man's fee, one a visit) + mithril, buy the Dragon dagger from Jakut and
// wield it. It starts in Zanaris, where Lost City leaves the bot with the Dramen staff worn and all else banked: the bank
// there is on the near side of the door. Elsewhere (a death, a restart) it banks where it is and brings the staff.
// With no dagger on the shelf, and none after the waits for one, it takes the Dragon longsword beside it.
// Ranged-prep's bow and arrows come along, so that it goes to the chickens from here.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { inZanaris } from '@conductor/lib/slayer/rules';
import { exact } from '@conductor/lib/intents';
import { MELEE_WEAPON } from '@conductor/plans/lib/ironman';
import { STARTER_ARROWS } from '@conductor/plans/ranged-prep';
import { IRON_ARROW, STARTER_BOW } from '@conductor/plans/lib/named';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';
import { armourFor, inUse } from '@conductor/plans/lib/weapon';
import { at, buy, locOp, tile, upTo, walk, wear, SCARCE } from '@conductor/plans/lib/phases';
import { px, seesShelf, wears } from '@conductor/plans/lib/view';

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
/** On the same counter, for 100,000: dearer, and some 4,000 ticks of knights, but without either Slayer takes 22,000 more. */
const LONGSWORD = exact('Dragon longsword', 'docs/slayer-rate.md, next to the dagger');
const LONG_PRICE = 100_000;
/** With a margin for the last one on the shelf. */
const LONG_COINS = 101_000;
const wornDagger = (v: PlanView) => v.worn(DAGGER) + v.worn(LONGSWORD) > 0;
const heldWeapon = (v: PlanView) => [DAGGER, LONGSWORD].filter(w => v.inv(w) > 0);
/** The dagger's waits are used up (it is back in 500 ticks, and a wait logged out stands past the paid door): the longsword. */
const settles = (v: PlanView) => !v.waitsOut && v.count('buy') > 0 && v.inv('Coins') >= LONG_PRICE;

export default definePlan({
    name: 'buy-dragon-dagger',
    description: 'Buy and wield a Dragon dagger at Jakut, Zanaris.',
    // Jakut asks 30,000 gp, or 30,300 for the last on his shelf, and the door man a cut Diamond: the bank and pack must hold them until the dagger is bought.
    // The Dramen staff (Lost City) opens the way to Jakut.
    bankNeeds: [{ item: 'Coins', count: PURSE }, { item: 'Diamond' }, { item: 'Dramen staff' }],
    // past the door the Diamond is already paid
    needsUnless: v => heldWeapon(v).length > 0 || wornDagger(v) || (pastDoor(v) && v.inv('Coins') >= PRICE),
    until: wornDagger,
    phases: [
        // Worn when the bank has it; the errand does without.
        phase(items, v => ({ equip: toPutOn(v) }), {
            name: 'wear-armour',
            when: v => toPutOn(v).length > 0,
            onFail: 'retry',
            maxFails: 2,
        }),
        phase(items, v => ({ equip: heldWeapon(v).slice(0, 1) }), {
            name: 'wield-dagger',
            when: v => heldWeapon(v).length > 0,
            onFail: 'retry',
            maxFails: 2,
        }),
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
            { onFail: 'continue', obtains: [DAGGER], counts: seesShelf('buy') },
            SCARCE,
        ),
        buy(
            'longsword',
            'Jakut',
            { x: 3252, z: 9572 },
            [{ item: LONGSWORD, count: 1, maxUnitPrice: LONG_COINS }],
            v => pastDoor(v) && wornStaff(v) && settles(v) && !wornDagger(v),
            { onFail: 'retry', maxFails: 2, obtains: [LONGSWORD] },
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
                    // the longsword's as well, where the bank has them: the door is paid at each way in
                    { item: 'Coins', count: (v.bank('Coins') ?? 0) >= LONG_COINS ? LONG_COINS : PURSE },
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
                    heldWeapon(v).length === 0 &&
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
