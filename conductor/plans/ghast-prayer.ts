// Prayer on Mort Myre ghasts after Nature Spirit: 750 Prayer XP a kill. The ghasts task hunts, refills the Druid pouch
// and prays at the grotto; the plan banks the Herbs and takes food at Canifis. Below Ranged 99 the kills are made by bow,
// which trains Ranged on the same ghasts; the bot picks its own arrows up again.
import { MELEE_WEAPON } from '@conductor/plans/lib/ironman';
import { resolve } from '@conductor/lib/intents';
import { against, STRONG } from '@conductor/plans/lib/weapon';
import { exactName } from '@conductor/lib/util';
import { definePlan, levelAtLeast, phase } from '@conductor/lib/plan';
import { BARRIER, DUNGEON_MET, inPaterdomusDungeon } from '@conductor/lib/slayer/spots';
import interact from '@conductor/tasks/interact';
import type { PlanView } from '@conductor/lib/plan';
import { bankAt, upTo, walk } from '@conductor/plans/lib/phases';
import { near } from '@conductor/plans/lib/view';
import ghasts, { herbsFillPack, noRoomForRefill } from '@conductor/tasks/ghasts';

/** Ghasts rot food only while the pouch is empty, during a refill; the food is for their weak hits over an hour. */
export const FOODS = ['Shark', 'Swordfish', 'Tuna'];
export const FOOD_HELD = 6;
const BANK = { x: 3512, z: 3480 };

export const MAGIC_BOW = 'Magic shortbow';
export const STARTER_BOW = 'Shortbow';
/** Stands for whichever weapon of Attack 60 the account has (`weaponOf`). */
export const SWORD = MELEE_WEAPON.name;
export const BRONZE = 'Bronze arrow';
export const IRON = 'Iron arrow';
export const STEEL = 'Steel arrow';
export const MITHRIL = 'Mithril arrow';

interface Loadout {
    /** The hunt phase and the bank phase made with this gear. */
    hunt: string;
    bank: string;
    /** It is the gear below this Ranged level. */
    below: number;
    weapon: string;
    ammo?: string;
    /** Passed over once none of its ammo is held and the bank is known to have none. */
    whileStocked?: boolean;
}
/** A bow's loadouts, its arrows in the order they are shot: each while it lasts, the last one named when all are gone. */
const bow = (below: number, weapon: string, arrows: [ammo: string, hunt: string, bank: string][]): Loadout[] =>
    arrows.map(([ammo, hunt, bank], i) => ({
        hunt,
        bank,
        below,
        weapon,
        ammo,
        whileStocked: i < arrows.length - 1,
    }));
const LOADOUTS: Loadout[] = [
    // a Shortbow fires no better than Iron
    ...bow(50, STARTER_BOW, [
        [IRON, 'hunt-starter', 'bank-shortbow'],
        [BRONZE, 'hunt-starter-bronze', 'bank-shortbow-bronze'],
    ]),
    // Steel is what Lowe sells
    ...bow(99, MAGIC_BOW, [
        [STEEL, 'hunt-bow', 'bank-magic'],
        [MITHRIL, 'hunt-bow-mithril', 'bank-magic-mithril'],
        [IRON, 'hunt-bow-iron', 'bank-magic-iron'],
        [BRONZE, 'hunt-bow-bronze', 'bank-magic-bronze'],
    ]),
    { hunt: 'hunt', bank: 'bank-dragon', below: Infinity, weapon: SWORD },
];
/** Every arrow of the quiver's kind the bank has. */
const ALL_ARROWS = 5000;

const held = (v: PlanView, item: string) => v.held(exactName(item)) > 0;
/** The sword's loadout, with whatever beats a ghast best. */
const MELEE = against('ghast_vis', { where: STRONG });
const weaponOf = (v: PlanView, l: Loadout) => {
    if (l.weapon !== SWORD) return l.weapon;
    const best = resolve(MELEE, v);
    return 'item' in best ? best.item : SWORD;
};
const itemsOf = (v: PlanView, l: Loadout) => (l.ammo ? [weaponOf(v, l), l.ammo] : [weaponOf(v, l)]);

/** Held, or the bank may hold it: it has not been seen, or has some. */
const stocked = (v: PlanView, item: string) => held(v, item) || v.bank(item) !== 0;

/** What the kills are made with at the account's Ranged level. */
export const gear = (v: PlanView): Loadout =>
    LOADOUTS.find(l => v.level('Ranged') < l.below && (!l.whileStocked || stocked(v, l.ammo!)))!;

export const needsBank = (v: PlanView) =>
    herbsFillPack(v.state) ||
    noRoomForRefill(v.state) ||
    FOODS.every(f => v.inv(f) === 0) ||
    !itemsOf(v, gear(v)).every(i => held(v, i));
const atBank = (v: PlanView) => near(v, BANK.x, BANK.z, 8);
/**
 * West of the Salve (after a death, or a walk that left Morytania): no walk leads back, only the temple's holy barrier.
 * The second box is the bank below the temple, where a walk east dead-ends.
 */
export const west = (v: PlanView) => v.z < 4000 && (v.x < 3400 || (v.x < 3424 && v.z > 3440 && v.z < 3482));

const HUNT = {
    // Sixteen spawns within 12 tiles of the centre.
    area: { x: 3462, z: 3382, radius: 18 },
    // Eight adjacent plants, two of them pear bushes (9 charges for three pears).
    bloom: { x: 3406, z: 3390 },
    charges: 90,
    banking: true,
};
const hunt = (l: Loadout) =>
    phase(
        ghasts,
        v =>
            l.ammo
                ? { ...HUNT, skill: 'Ranged' as const, weapon: l.weapon, ammo: l.ammo }
                : { ...HUNT, weapon: weaponOf(v, l) },
        {
            name: l.hunt,
            when: v => !needsBank(v) && gear(v) === l,
            // Not on the arrows running out: the task picks its pile up first, then ends `out-of-ammo` itself.
            until: v => gear(v).weapon !== l.weapon,
            onFail: 'retry',
            maxFails: 3,
        },
    );

/** The bank visit while `l` is the gear: everything else goes in, the food too, so the pack carries FOOD_HELD of it. */
const restock = (l: Loadout) =>
    bankAt(
        l.bank,
        { ...BANK, radius: 8 },
        {
            keep: [
                'Silver sickle(b)',
                'Druid pouch',
                ...(l.weapon === SWORD ? [MELEE] : [l.weapon]),
                ...(l.ammo ? [l.ammo] : []),
            ],
            take: [
                ...FOODS.map(f => ({ ...upTo(f, FOOD_HELD), fillTo: { items: FOODS, count: FOOD_HELD } })),
                ...(l.weapon === SWORD ? [MELEE] : [{ ...upTo(l.weapon, 1), fillTo: { items: [l.weapon], count: 1 } }]),
                ...(l.ammo ? [upTo(l.ammo, ALL_ARROWS)] : []),
            ],
        },
        v => needsBank(v) && atBank(v) && gear(v) === l,
    );

const RANGED_ONLY = 'ghast-ranged';

/**
 * The ghast hunt as `ghast-prayer` (to Prayer 99, a melee weapon of Attack 60 once Ranged is 99) or `ghast-ranged` (to Ranged 99
 * only: Prayer goes on faster at the Bone Yard, plans/bone-yard-prayer.ts).
 */
export const ghastPlan = (name: 'ghast-prayer' | 'ghast-ranged') =>
    definePlan({
        name,
        rateSkill: name === RANGED_ONLY ? 'Ranged' : 'Prayer',
        description:
            name === RANGED_ONLY
                ? 'Ranged to 99 on Mort Myre ghasts after Nature Spirit (with 750 Prayer XP a kill): a Shortbow and Iron arrows below 50, then a Magic shortbow and Steel arrows, then Mithril, then Iron; Bronze once those are gone; Attack 60 and Lost City done are needed from the start; Herbs banked and food (Shark, Swordfish or Tuna) taken at Canifis'
                : 'Prayer from Mort Myre ghasts after Nature Spirit, by bow below Ranged 99 (training Ranged too: a Shortbow and Iron arrows below 50, then a Magic shortbow and Steel arrows, then Mithril, then Iron; Bronze once those are gone) and by a melee weapon of Attack 60 after; Attack 60 and Lost City done are needed from the start; Herbs banked and food (Shark, Swordfish or Tuna) taken at Canifis',
        requires: {
            'Nature Spirit done': v => v.questDone('druidspirit'),
            'Lost City done': v => v.questDone('zanaris'),
            ...levelAtLeast('attack', 60),
            // Asked at the bank only, so a run out of arrows or food ends outside the swamp.
            [`the gear of its Ranged level held or banked (${STARTER_BOW} and ${IRON} or ${BRONZE} below 50, ${MAGIC_BOW} and ${STEEL}, ${MITHRIL}, ${IRON} or ${BRONZE} below 99, then a melee weapon of Attack 60; Lowe in Varrock sells arrows)`]:
                v => !atBank(v) || itemsOf(v, gear(v)).every(i => stocked(v, i)),
            [`food held or banked (${FOODS.join(', ')})`]: v => !atBank(v) || FOODS.some(f => stocked(v, f)),
        },
        kit: [{ item: 'Silver sickle(b)' }, { item: 'Druid pouch' }],
        // Ranged 50 to 99 measured 1,990 Steel arrows fired and 1,420 picked up, 570 lost (one run). The Shortbow of the
        // levels below 50 (ranged-prep leaves it) is in `requires`.
        bankNeeds: [
            { item: new RegExp(`^(${FOODS.join('|')})$`, 'i'), count: FOOD_HELD, label: `fish (${FOODS.join(', ')})` },
            ...(name === RANGED_ONLY ? [] : [{ item: MELEE, count: 1, label: 'a melee weapon of Attack 60' }]),
            { item: MAGIC_BOW, count: 1 },
            {
                item: new RegExp(`^(${STEEL}|${MITHRIL}|${IRON})$`, 'i'),
                count: 600,
                label: `arrows (${STEEL}, ${MITHRIL} and ${IRON})`,
            },
        ],
        // Not checked again on a restart that holds the bow and arrows, nor once Ranged is done.
        needsUnless: v =>
            v.level('Ranged') >= 99 || (held(v, MAGIC_BOW) && [STEEL, MITHRIL, IRON].some(a => held(v, a))),
        until: v => (name === RANGED_ONLY ? v.level('Ranged') >= 99 : v.level('Prayer') >= 99),
        phases: [
            walk('to-barrier', BARRIER.at, west, undefined, { met: DUNGEON_MET, tolerance: 2 }),
            phase(interact, BARRIER, { name: 'barrier', when: v => inPaterdomusDungeon(v), maxFails: 3 }),
            walk('to-bank', BANK, v => needsBank(v) && !atBank(v), undefined, {
                flee: true,
                met: ['quest:druidspirit>=1'],
                tolerance: 3,
            }),
            ...LOADOUTS.map(restock),
            ...LOADOUTS.map(hunt),
        ],
    });

export default ghastPlan('ghast-prayer');
