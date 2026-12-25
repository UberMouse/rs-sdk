// Prayer on Mort Myre ghasts after Nature Spirit: 750 Prayer XP a kill. The ghasts task hunts, refills the Druid pouch
// and prays at the grotto; the plan banks the Herbs and takes food at Canifis. Below Ranged 99 the kills are made by bow,
// which trains Ranged on the same ghasts; the bot picks its own arrows up again, and with none left, or no bow, buys more at Lowe's
// (plans/lib/arrow-trip.ts).
import { foodOf } from '@conductor/lib/food';
import { armourAt, arrowsFor, BOW, type Intent, toKeep, toTake } from '@conductor/lib/intents';
import { against, STRONG } from '@conductor/plans/lib/weapon';
import { definePlan, levelAtLeast, phase } from '@conductor/lib/plan';
import { BARRIER, DUNGEON_MET, inPaterdomusDungeon } from '@conductor/lib/slayer/spots';
import interact from '@conductor/tasks/interact';
import type { PlanView, Predicate } from '@conductor/lib/plan';
import { arrowsPayable, arrowTrip, fetchingArrows } from '@conductor/plans/lib/arrow-trip';
import { bankAt, walk } from '@conductor/plans/lib/phases';
import { near } from '@conductor/plans/lib/view';
import ghasts, { herbsFillPack, noRoomForRefill } from '@conductor/tasks/ghasts';
import { MAGIC_SHORTBOW } from '@conductor/plans/lib/named';

/** Ghasts rot food only while the pouch is empty, during a refill; the food is for their weak hits over an hour. */
const FOOD = foodOf(10);
/**
 * Taken before a Shark: a death keeps the three dearest things, one of a pile each, and two Sharks (300 coins) would push out the
 * Silver sickle(b) (250). Of a Swordfish (200) and less it is kept.
 */
const UNDER_SHARK: Intent = { ...FOOD, where: { ...FOOD.where, sure: { min: 10, max: 14 } } };
/** Banked, enough to begin on, and a trip's in body armour. */
const LEAST_FOOD = 6;
const BODY = armourAt('body', 'ghast_vis');
/**
 * A trip's fish. A Herb comes every 155 ticks and takes a slot, so a trip is longest when fish and slots run out together. With six
 * Tuna and nothing on the body eight of ten hunts on the public server ended for want of food (2026-12-24, a Tuna each 320 ticks);
 * in a Mithril platebody and platelegs the ghasts do half the damage, and the Herbs fill the pack first.
 */
export const foodHeld = (v: PlanView): number => (v.worn(BODY) > 0 ? LEAST_FOOD : 8);
const BANK = { x: 3512, z: 3480 };
const SICKLE = 'Silver sickle(b)';
/** Empty or filled. */
const POUCH = 'Druid pouch';

/** Taken a visit beyond those worn, the best first: three in ten shots are lost, and each kind is a slot less for Herbs. */
export const ARROWS_HELD = 200;
/** What a Magic shortbow shoots that is worth starting with. */
const ARROWS: Intent = { best: 'arrow', where: { tier: { max: 50 }, rangeStrength: { min: 10 } } };
/** With whatever beats a ghast best. */
const MELEE = against('ghast_vis', { where: STRONG });

/** What the kills are made with at the account's Ranged level. */
const byBow = (v: PlanView) => v.level('Ranged') < 99;
const gear = (v: PlanView): Intent[] => (byBow(v) ? [BOW, arrowsFor(v)] : [MELEE]);
/** The bank has a better bow than the one held: a trip for it pays, as the Magic shortbow's at 50 over a Shortbow. */
const newBow = (v: PlanView) => byBow(v) && toTake(BOW, v) !== undefined;

/** Held, or the bank may hold it: it has not been seen, or has some. */
const stocked = (v: PlanView, item: Intent) => v.held(item) > 0 || v.bank(item) !== 0;

export const needsBank = (v: PlanView) =>
    herbsFillPack(v.state) ||
    noRoomForRefill(v.state) ||
    v.inv(FOOD) === 0 ||
    newBow(v) ||
    !gear(v).every(i => v.held(i) > 0);
/**
 * The account can hunt from where it stands: the quests, and all the hunt takes held or known to be banked (an unread bank has none).
 * Not the fish: plans/ghast-food.ts fetches those.
 */
export const canHunt = (v: PlanView): boolean =>
    v.questDone('druidspirit') &&
    v.questDone('zanaris') &&
    v.level('Attack') >= 60 &&
    [SICKLE, POUCH, ...gear(v)].every(
        i => v.held(i) + (v.bank(i) ?? 0) > 0 || (typeof i !== 'string' && arrowsPayable(v)),
    );
/**
 * A death took what the hunt needs: no more ghasts for this account. The pouch nobody gives twice. A new Silver sickle could be blessed
 * at the grotto (quest_druidspirit.rs2, sickle_altar), but no errand does that yet. Never on a bank not read.
 */
export const huntLost = (v: PlanView): boolean => [SICKLE, POUCH].some(i => v.held(i) === 0 && v.bank(i) === 0);
const atBank = (v: PlanView) => near(v, BANK.x, BANK.z, 8);
/** What the kills are made with is there, or the coins for it. */
const geared = (v: PlanView) => gear(v).every(i => stocked(v, i)) || fetchingArrows(v);
/**
 * West of the Salve (after a death, or a walk that left Morytania): no walk leads back, only the temple's holy barrier.
 * The second box is the bank below the temple, where a walk east dead-ends.
 * A dungeon keeps the x of the land above it, so one on the mainland is west as well, and one in Morytania is not.
 */
export const west = (v: PlanView) => v.x < 3400 || (v.x < 3424 && v.z > 3440 && v.z < 3482);

const HUNT = {
    // Sixteen spawns within 12 tiles of the centre.
    area: { x: 3462, z: 3382, radius: 18 },
    // Eight adjacent plants, two of them pear bushes (9 charges for three pears).
    bloom: { x: 3406, z: 3390 },
    charges: 90,
    banking: true,
};
/** A hunt shoots one kind of arrow, the best held: the task ends when it is gone, and the next hunt shoots the next kind. */
const hunt = (name: string, params: (v: PlanView) => object, when: Predicate) =>
    phase(ghasts, v => ({ ...HUNT, ...params(v) }), {
        name,
        when: v => !needsBank(v) && when(v),
        // Not on the arrows running out: the task picks its pile up first, then ends `out-of-ammo` itself.
        until: v => !when(v) || newBow(v),
        onFail: 'retry',
        maxFails: 3,
    });

const RANGED_ONLY = 'ghast-ranged';

/**
 * The ghast hunt as `ghast-prayer` (to Prayer 99, a melee weapon of Attack 60 once Ranged is 99) or `ghast-ranged` (to Ranged 99
 * only: Prayer goes on faster at the Bone Yard, plans/bone-yard-prayer.ts).
 */
export const ghastPlan = (name: 'ghast-prayer' | 'ghast-ranged') =>
    definePlan({
        name,
        healAtBank: true,
        rateSkill: name === RANGED_ONLY ? 'Ranged' : 'Prayer',
        description:
            name === RANGED_ONLY
                ? 'Ranged to 99 on Mort Myre ghasts after Nature Spirit (with 750 Prayer XP a kill): the best bow of its level and the best arrows that shoots; Attack 60 and Lost City done are needed from the start; Herbs banked and food healing 10 or more taken at Canifis'
                : 'Prayer from Mort Myre ghasts after Nature Spirit, by bow below Ranged 99 (training Ranged too: the best bow of its level and the best arrows that shoots) and by a melee weapon of Attack 60 after; Attack 60 and Lost City done are needed from the start; Herbs banked and food healing 10 or more taken at Canifis',
        requires: {
            'Nature Spirit done': v => v.questDone('druidspirit'),
            'Lost City done': v => v.questDone('zanaris'),
            ...levelAtLeast('attack', 60),
            // Asked at the bank only, so a run out of arrows or food ends outside the swamp.
            'the gear of its Ranged level held or banked (a bow and arrows it shoots below 99, or the coins for them at Lowe in Varrock; then a melee weapon of Attack 60)':
                v => !atBank(v) || geared(v),
            'food healing 10 or more held or banked': v => !atBank(v) || stocked(v, FOOD),
        },
        kit: [{ item: SICKLE }, { item: POUCH }],
        // Ranged 50 to 99 measured 1,990 Steel arrows fired and 1,420 picked up, 570 lost (one run). The Shortbow of the
        // levels below 50 (ranged-prep leaves it) is in `requires`.
        bankNeeds: [
            { item: FOOD, count: LEAST_FOOD },
            ...(name === RANGED_ONLY ? [] : [{ item: MELEE, count: 1, label: 'a melee weapon of Attack 60' }]),
            // by name: below Ranged 50 no bow of its tier is usable yet
            { item: MAGIC_SHORTBOW, count: 1 },
            // with fewer it fetches more on the way (arrowTrip)
            { item: ARROWS, count: 600, label: 'arrows (Iron or better)', optional: true },
        ],
        // Not checked again on a restart that holds the bow and arrows, nor once Ranged is done.
        needsUnless: v => v.level('Ranged') >= 99 || (v.held(MAGIC_SHORTBOW) > 0 && v.held(ARROWS) > 0),
        // Of its `requires`. The route comes back with a bow or the coins, and fishes for the other.
        deadEnds: {
            'no-bow': (v: PlanView) => atBank(v) && byBow(v) && !geared(v),
            ...(name !== RANGED_ONLY && { 'no-fish': (v: PlanView) => atBank(v) && !stocked(v, FOOD) }),
        },
        until: v => (name === RANGED_ONLY ? v.level('Ranged') >= 99 : v.level('Prayer') >= 99),
        phases: [
            ...arrowTrip([SICKLE, POUCH]),
            walk('to-barrier', BARRIER.at, west, undefined, { met: DUNGEON_MET, tolerance: 2 }),
            phase(interact, BARRIER, {
                name: 'barrier',
                when: v => inPaterdomusDungeon(v),
                onFail: 'retry',
                maxFails: 3,
            }),
            walk('to-bank', BANK, v => needsBank(v) && !atBank(v), undefined, {
                flee: true,
                met: ['quest:druidspirit>=1'],
                tolerance: 3,
            }),
            // everything else goes in, the food too, so the pack carries foodHeld of it
            bankAt(
                'restock',
                { ...BANK, radius: 8 },
                v => ({
                    keep: [SICKLE, POUCH, ...gear(v)],
                    take: [
                        { fill: UNDER_SHARK, count: foodHeld(v) },
                        { fill: FOOD, count: foodHeld(v) },
                        ...(byBow(v)
                            ? [BOW, { fill: arrowsFor(v), count: ARROWS_HELD + v.worn(arrowsFor(v)) }]
                            : [MELEE]),
                    ],
                }),
                v => needsBank(v) && atBank(v),
            ),
            hunt('hunt-bow', v => ({ skill: 'Ranged', weapon: toKeep(BOW, v), ammo: toKeep(arrowsFor(v), v) }), byBow),
            hunt(
                'hunt',
                v => ({ weapon: toKeep(MELEE, v) }),
                v => !byBow(v),
            ),
        ],
    });

export default ghastPlan('ghast-prayer');
