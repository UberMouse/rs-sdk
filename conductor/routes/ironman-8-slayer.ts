// Fresh Iron Man, part 8: Slayer 1 to 99 from Chaeldar (Turael for the tasks she cannot be fought), which also ends any
// melee level still under 99, and then the Bone Yard, which tops Prayer up. Chaeldar takes combat 70 and Lost City; the parts
// before give combat 120 or more.
import { planeOf } from '@conductor/lib/connectors';
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { FISH, KEBAB, ownedHp } from '@conductor/lib/food';
import { DRAGON_WEAPON, DRAGON_WEAPON_PATTERN, DRAGON_WEAPONS } from '@conductor/lib/melee-weapon';
import { dkReady } from '@conductor/plans/dk-prep';
import { inCell } from '@conductor/plans/dusty-key';
import { AIR_LOW } from '@conductor/plans/slayer-air-runes';
import { spareFishHp } from '@conductor/plans/slayer-food';
import { outOfDungeon } from '@conductor/plans/lib/out-of-dungeon';
import { inWild } from '@conductor/plans/lost-city';
import { findSkill } from '@conductor/lib/util';
import { bankInView } from '@conductor/actions/bank';
import { GEM_ITEM, TELEPORT_RUNES } from '@conductor/lib/slayer/rules';
import { HARD, SLAYER_GEAR } from '@conductor/lib/slayer/spots';
import {
    amuletWool,
    ARMOUR,
    GOUTWEED_EATEN,
    goutweedHp,
    owned,
    ROPES,
    SLAYER_FOOD_HP,
    SLAYER_LAWS,
    SLAYER_RUNES,
    SLAYER_VISIT_LAWS,
    slayerDone,
    slayerHp,
} from '@conductor/plans/lib/ironman';
import { poisonWanted } from '@conductor/plans/poison-dagger';
import { amuletWanted } from '@conductor/plans/power-amulet';
import bank from '@conductor/tasks/bank';
import herblore from '@conductor/tasks/herblore';
import items from '@conductor/tasks/items';

/** Law runes the block may have cast before its first kills take Slayer past 1. */
const LAWS_BEFORE_KILLS = 20;

const wielded = (v: PlanView) => v.worn(DRAGON_WEAPON) > 0;
/**
 * Of the runes slayer-supplies bought, the share that still counts as bought: teleports are cast while Slayer is still 1,
 * and a restart there must not walk back to the Guild for the few spent.
 */
const KEPT_AT_SLAYER_1 = 0.75;
/** Under half the block's food a restart buys it full again: what is left would not last to 99. */
const MID_BLOCK_HP = SLAYER_FOOD_HP / 2;
const prayerDone = (v: PlanView) => v.level('Prayer') >= 99;
const rangedDone = (v: PlanView) => v.level('Ranged') >= 99;
/** Among the baby blue dragons with their gate's key: a restart there goes on. */
const atDragons = (v: PlanView) => v.within({ x: 2898, z: 9766, radius: 20 }) && v.inv('Dusty key') > 0;
/**
 * Fish HP for the Bone Yard: the 14 Swordfish it ate from Prayer 89 (c5time5) and a pack lost to a death, as a restart
 * after one does not fish again. Never over what the food plan stops at, or the prep would never be met.
 */
const YARD_HP = 400;
/** The food held for the block's start, the goutweed trips' share of the fish left to them. */
const slayerFoodHeld = (v: PlanView) => ownedHp(v, [KEBAB]) + spareFishHp(v, ownedHp(v, FISH));

/**
 * What a food trip in the middle of the block banks and the plan would buy again (the gear) or fetch from Zanaris (the gem that
 * names the task): its restock never withdraws them.
 */
const SLAYER_KIT = [...SLAYER_GEAR.filter(g => g.slot !== 'stack').map(g => g.item), GEM_ITEM];

const HORN = 'Unicorn horn dust';
/** An Antipoison's parts. */
const CURE = [HORN, 'Marrentill', 'Vial of water'];
/** The herb is on the water and the dust still to go in. */
const cureMixing = (v: PlanView) => v.inv(HORN) > 0 && v.inv('Unfinished potion') > 0;

/** The Slayer block is under way: the first task's kills are in. */
const slayerBegun = (v: PlanView) => (findSkill(v.state, 'Slayer')?.baseLevel ?? 1) >= 2;

/**
 * The block is under way and the pack still holds the food of a fight: a restart goes on where the bot stands (a trip to
 * a bank is ~500 ticks from the Tower). Not at a bank, where reading one costs nothing and the earlier legs are judged:
 * a block ended there for want of a rope buys one. Reads no bank contents.
 */
const inTheField = (v: PlanView) =>
    slayerBegun(v) && !bankInView(v.state) && FISH.reduce((n, f) => n + v.inv(f), 0) >= HARD.min;

export default defineRoute({
    name: 'ironman-8-slayer',
    legs: [
        {
            name: 'slayer-food',
            plan: 'slayer-food',
            // Once the block is under way a resume buys again only with under half the block's food: the Slayer
            // plan never gets more, it ends `plan requires`.
            until: v =>
                slayerDone(v) ||
                (v.level('Slayer') >= 2 ? ownedHp(v) >= MID_BLOCK_HP : slayerFoodHeld(v) >= slayerHp(v)),
            maxTicks: 2_000, // 130 kebabs at most, about 2 ticks each and the trips
        },
        {
            // Mid-block only: the start's are bought with the Law runes (slayer-supplies). What the shelf had is enough.
            name: 'slayer-air-runes',
            plan: 'slayer-air-runes',
            until: v =>
                slayerDone(v) || v.level('Slayer') < 2 || v.level('Slayer') >= 99 || owned(v, 'Air rune') >= AIR_LOW,
            enough: () => true,
            maxTicks: 2_000,
        },
        {
            name: 'slayer-supplies',
            plan: 'slayer-supplies',
            // past level 1 the block has begun and Kalphite trips use them up: a resume buys again only once one is out
            until: v =>
                slayerDone(v) ||
                (v.level('Slayer') >= 2
                    ? owned(v, 'Rope') >= 1 && owned(v, 'Shantay pass') >= 1
                    : owned(v, 'Rope') >= ROPES &&
                      owned(v, 'Shantay pass') >= ROPES &&
                      owned(v, 'Ball of wool') >= amuletWool(v) &&
                      owned(v, 'Law rune') >= SLAYER_VISIT_LAWS * KEPT_AT_SLAYER_1 &&
                      Object.entries(SLAYER_RUNES).every(([rune, n]) => owned(v, rune) >= n * KEPT_AT_SLAYER_1)),
            // a short shelf: the block starts with what there is, down to what its own gate asks
            enough: v =>
                owned(v, 'Rope') >= 1 &&
                owned(v, 'Shantay pass') >= 1 &&
                owned(v, 'Law rune') >= SLAYER_LAWS - LAWS_BEFORE_KILLS,
            maxTicks: 4_000,
        },
        {
            // Only once a death has taken the last one: Lost City leaves two spares in the bank.
            name: 'dramen-staff',
            plan: 'recut-dramen',
            // `held`, not `owned`: the last one may be on the bot's weapon hand. A restart between the carving and the
            // way out runs the plan again: no later leg can walk out of the Entrana dungeon or the Wilderness.
            until: v =>
                slayerDone(v) ||
                (v.held('Dramen staff') + (v.bank('Dramen staff') ?? 0) > 0 &&
                    planeOf(v.floor, v.x, v.z) !== '0u-entrana-dungeon' &&
                    !inWild(v)),
            maxTicks: 3_000,
        },
        {
            // skipped without a poison banked; a leg of its own, as the amulet's may have nothing to do
            name: 'poison-dagger',
            plan: 'poison-dagger',
            until: v => v.level('Slayer') >= 2 || !poisonWanted(v),
            maxTicks: 1_000,
        },
        {
            // Beside the Shantay passes' shop, then on to Zanaris, where Chaeldar is.
            name: 'power-amulet',
            plan: 'power-amulet',
            // Wanted only while the pieces are owned: the fights go on without it.
            until: v => slayerDone(v) || !amuletWanted(v),
            maxTicks: 6_000, // the Cosmic rune is a 5/128 drop: about 900 on average
        },
        {
            name: 'slayer-99',
            plan: 'slayer-chaeldar',
            // A restart mid-task goes on where it stands: the plan needs no bank open to fight (500 ticks from the Tower).
            bankOnDemand: inTheField,
            // Asked before every phase, and teleports are cast while Slayer is still 1: hence the allowance. A plan run
            // handed no record has not seen the bank until it opens it, so an unseen bank is not judged; the route's own check is,
            // as an unread bank changes this answer and makes the route open it.
            requires: {
                [`${SLAYER_LAWS - LAWS_BEFORE_KILLS} Law runes held or banked for teleports`]: v =>
                    v.level('Slayer') >= 2 ||
                    v.bank('Law rune') === undefined ||
                    owned(v, 'Law rune') >= SLAYER_LAWS - LAWS_BEFORE_KILLS,
            },
            // the Magic and Herblore parts leave a staff wielded and the sword banked
            prep: [
                // Two Antipoisons off the shelf: a poison brought Hitpoints to 13 (c6fresh1), and the restock takes a banked one.
                {
                    name: 'cure-herbs',
                    task: bank,
                    params: { depositAllExcept: [], withdraw: CURE.map(item => ({ item, count: 2, upTo: true })) },
                    until: v => CURE.some(i => owned(v, i) === 0) || CURE.every(i => v.inv(i) > 0) || cureMixing(v),
                    maxTicks: 1_000,
                },
                {
                    name: 'cure-mix',
                    task: herblore,
                    params: { herbs: ['Marrentill'], pairs: [{ unf: 'Marrentill', secondary: HORN }] },
                    until: v => !CURE.every(i => v.inv(i) > 0) && !cureMixing(v),
                    maxTicks: 200,
                },
                {
                    // The sword may already be held, which skips fetch-weapon: the pack is banked here, so the gem
                    // purchase and the first task start with room. The coins too: a death with all of them in the
                    // pack left none for the gem that names the live task, and Chaeldar gives no other. The plan
                    // fetches what a buy, a fare or a fee takes.
                    name: 'bank-pack',
                    task: bank,
                    params: { depositAllExcept: [...DRAGON_WEAPONS] },
                    until: v =>
                        (findSkill(v.state, 'Slayer')?.baseLevel ?? 1) >= 2 ||
                        v.state.inventory.every(i => DRAGON_WEAPON.test(i.name)),
                    maxTicks: 3_000,
                },
                {
                    name: 'fetch-weapon',
                    task: bank,
                    params: {
                        depositAllExcept: [],
                        // The plan's restock may be a teleport away.
                        withdraw: TELEPORT_RUNES.map(({ item, count }) => ({ item, count, upTo: true })),
                        kit: [
                            { item: DRAGON_WEAPON_PATTERN },
                            ...[...ARMOUR, ...SLAYER_KIT].map(a => ({ item: `^${a}$`, optional: true })),
                        ],
                    },
                    until: v =>
                        v.held(DRAGON_WEAPON) > 0 &&
                        ARMOUR.every(a => v.held(a) > 0 || v.bank(a) === 0) &&
                        SLAYER_KIT.every(a => v.held(a) > 0 || (v.bank(a) ?? 0) === 0),
                    maxTicks: 3_000,
                },
                {
                    name: 'wield-weapon',
                    task: items,
                    params: { equip: [DRAGON_WEAPON_PATTERN] },
                    // Not on a restart mid-block: the plan puts the kit back itself, and here it would take a bow or the
                    // Nose peg off in front of the monsters they are for.
                    until: v => slayerBegun(v) || wielded(v) || v.inv(DRAGON_WEAPON) === 0,
                    maxTicks: 100,
                },
                // one each: a piece the account does not own is skipped
                ...ARMOUR.map(a => ({
                    name: `wear-${a.split(' ')[1]}`,
                    task: items,
                    params: { equip: [`^${a}$`] },
                    until: (v: PlanView) => (a.endsWith('helm') && slayerBegun(v)) || v.worn(a) > 0 || v.inv(a) === 0,
                    maxTicks: 100,
                })),
            ],
            until: slayerDone,
            maxTicks: 250_000, // model about 100,000 (conductor/docs/slayer-rate.md)
        },
        // Only for an account that lost its Druid pouch (part 5): the ghasts have trained Ranged otherwise. After Slayer, whose
        // Hitpoints and Defence make the dragons' hits small, and before the Bone Yard, as the plan buries their bones.
        {
            name: 'ranged-dragons',
            plan: 'ranged-dragons',
            prep: [
                ...outOfDungeon(v => rangedDone(v) || atDragons(v)),
                {
                    // the weapon and food for the Jailer, when a death in the block took the key
                    name: 'dragons-key-kit',
                    plan: 'dk-prep',
                    until: v => rangedDone(v) || owned(v, 'Dusty key') > 0 || dkReady(v),
                    maxTicks: 1_000,
                },
                {
                    name: 'dragons-key',
                    plan: 'dusty-key',
                    until: v => rangedDone(v) || (owned(v, 'Dusty key') > 0 && !inCell(v)),
                    maxTicks: 3_500,
                },
            ],
            until: rangedDone,
            // from Ranged 40 at most about 17,000 of fighting (57 XP a tick measured from 40 to 73: 33 with the Shortbow to 58,
            // then 82 with the Magic shortbow) and the trips for food
            maxTicks: 30_000,
        },
        // The rest of Prayer, at the Wilderness Bone Yard. It comes after Slayer so that the bones Slayer buries (about
        // 110,000 XP on average, far more than the 60,000 a top-up sized beforehand could leave them) all count. Nothing is
        // worn and a death costs the fish and the walk back: the plan ends on one, and is started again.
        {
            name: 'bone-yard-prayer',
            plan: 'bone-yard-prayer',
            // the last Slayer kill can be where the plan's walk to Edgeville does not start
            prep: [
                ...outOfDungeon(prayerDone),
                {
                    // fished here when the block ate it: the last of Herblore, next, takes what is over
                    name: 'yard-food',
                    plan: 'goutweed-food',
                    until: v => prayerDone(v) || ownedHp(v, GOUTWEED_EATEN) >= Math.min(YARD_HP, goutweedHp(v)),
                    maxTicks: 6_000,
                },
            ],
            restartsOnDeath: 3,
            until: prayerDone,
            maxTicks: 30_000, // 17,048 measured from Prayer 89
        },
    ],
});
