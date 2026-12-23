// Fresh Iron Man, part 8: Slayer 1 to 99 from Chaeldar (Turael for the tasks she cannot be fought), which also ends any
// melee level still under 99, and then the Bone Yard, which tops Prayer up, or the ghasts where other players have the
// yard. Chaeldar takes combat 70 and Lost City; the parts before give combat 120 or more.
import { arrowCoins } from '@conductor/plans/lib/arrow-trip';
import { ghastHp } from '@conductor/plans/ghast-food';
import { stealHp } from '@conductor/plans/goutweed-food';
import { planeOf } from '@conductor/lib/connectors';
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute, type PrepLeg } from '@conductor/lib/route';
import { FISH, KEBAB, ownedHp } from '@conductor/lib/food';
import { SLAYER_WEAPON } from '@conductor/lib/slayer/rules';
import { runeKit } from '@conductor/plans/lib/rune-kit';
import { wearPreps, wieldPrep } from '@conductor/plans/lib/weapon';
import { toKeep } from '@conductor/lib/intents';
import { dkReady } from '@conductor/plans/dk-prep';
import { inCell } from '@conductor/plans/dusty-key';
import { AIR_LOW } from '@conductor/plans/slayer-air-runes';
import { spareFishHp } from '@conductor/plans/slayer-food';
import { outOfDungeon } from '@conductor/plans/lib/out-of-dungeon';
import { inWild } from '@conductor/plans/lost-city';
import { findSkill } from '@conductor/lib/util';
import { GEM_ITEM, TELEPORT_RUNES } from '@conductor/lib/slayer/rules';
import { SLAYER_GEAR } from '@conductor/lib/slayer/spots';
import {
    amuletWool,
    ARMOUR,
    xpOf,
    forRunecraft,
    forSlayer,
    KEPT_AT_SLAYER_1,
    owned,
    ROPES,
    SLAYER_FOOD_HP,
    SLAYER_LAWS_WAITED,
    SLAYER_RUNES,
    SLAYER_VISIT_LAWS,
    slayerDone,
    slayerHp,
    GOUTWEED_EATEN,
} from '@conductor/plans/lib/ironman';
import { poisonWanted } from '@conductor/plans/poison-dagger';
import { NO_LAW_TRIP, tripUnderWay } from '@conductor/plans/body-runecraft';
import { lawsForSlayer } from '@conductor/plans/own-laws';
import { amuletWanted } from '@conductor/plans/power-amulet';
import bank from '@conductor/tasks/bank';

/** Under half the block's food a restart buys it full again: what is left would not last to 99. */
const MID_BLOCK_HP = SLAYER_FOOD_HP / 2;
const prayerDone = (v: PlanView) => v.level('Prayer') >= 99;
const rangedDone = (v: PlanView) => v.level('Ranged') >= 99;
/** Among the baby blue dragons with their gate's key: a restart there goes on. */
const atDragons = (v: PlanView) => v.within({ x: 2898, z: 9766, radius: 20 }) && v.inv('Dusty key') > 0;
/**
 * Food HP for the Bone Yard, kebabs included: the 14 Swordfish it ate from Prayer 89 (c5time5) and a pack lost to a death, as a restart
 * after one does not fish again. Never over what the food plan stops at, or the prep would never be met.
 */
const YARD_HP = 400;
/** On the hunt of ghast-prayer (its pouch in the pack, in Morytania): a restart there goes on, unless the yard's plan has it back. */
const atGhasts = (v: PlanView) => v.inv('Druid pouch') > 0 && v.x >= 3400;
/** Fished where the block ate it, kebabs and all: the last of Herblore, next, takes what is over. */
const YARD_FOOD: PrepLeg = {
    name: 'yard-food',
    plan: 'goutweed-food',
    until: v => prayerDone(v) || ownedHp(v) >= Math.min(YARD_HP, stealHp(v)),
    maxTicks: 6_000,
};
/** The food held for the block's start, the goutweed trips' share of the fish left to them. */
const slayerFoodHeld = (v: PlanView) => ownedHp(v, [KEBAB]) + spareFishHp(v, ownedHp(v, FISH));

/**
 * What a food trip in the middle of the block banks and the plan would buy again (the gear) or fetch from Zanaris (the gem that
 * names the task): its restock never withdraws them.
 */
const SLAYER_KIT = [...SLAYER_GEAR.filter(g => g.slot !== 'stack').map(g => g.item), GEM_ITEM];

/** The Slayer block is under way: the first task's kills are in. */
const slayerBegun = (v: PlanView) => (findSkill(v.state, 'Slayer')?.baseLevel ?? 1) >= 2;

/** Before the block only: once it is under way it walks where it has none to cast. */
const lawsMade = (v: PlanView) => slayerDone(v) || slayerBegun(v) || lawsForSlayer(v);

/** Its armour went to the bank before the block: only a leg that makes Law runes gives Runecraft XP this early. */
const strippedForLaws = (v: PlanView) => xpOf(v, 'Runecraft') > 0 && !slayerBegun(v);

/** What the walks between the block's purchases and its start leave of them. */
const LEFT = { keep: [forSlayer, forRunecraft] };

/** The Ropes and Shantay passes slayer-supplies lacks, at its own budget for each. */
const suppliesCoins = (v: PlanView) => {
    const want = v.level('Slayer') >= 2 ? 1 : ROPES;
    const short = (item: string) => Math.max(0, want - owned(v, item));
    return slayerDone(v) ? 0 : 40 * short('Rope') + 10 * short('Shantay pass');
};

export default defineRoute({
    name: 'ironman-8-slayer',
    spells: true,
    legs: [
        {
            name: 'slayer-food',
            plan: 'slayer-food',
            prep: [runeKit],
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
            onlySaves: true, // put off, the block goes on and walks
            spends: 3_000,
            until: v =>
                slayerDone(v) || v.level('Slayer') < 2 || v.level('Slayer') >= 99 || owned(v, 'Air rune') >= AIR_LOW,
            enough: () => true,
            spells: LEFT,
            maxTicks: 2_000,
        },
        {
            name: 'slayer-supplies',
            plan: 'slayer-supplies',
            // the Ropes and passes, which every Kalphite trip uses up; of the runes what the coins reach
            coins: suppliesCoins,
            spends: 41_000,
            prep: [runeKit],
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
            // a short shelf: slayer-laws makes them once the waits are used up
            waitFor: v => owned(v, 'Law rune') >= SLAYER_LAWS_WAITED,
            enough: v => owned(v, 'Rope') >= 1 && owned(v, 'Shantay pass') >= 1,
            maxTicks: 4_000,
        },
        // Only when the waits of the visit before left the Guild's Law shelf bare: the Laws are made at the Law altar, which Runecraft
        // would come to in any case.
        {
            name: 'slayer-laws',
            plan: 'own-laws',
            ifBare: { at: 'slayer-supplies', item: 'Law rune' },
            deadEnds: [NO_LAW_TRIP],
            trains: ['Runecraft', 'Mining'],
            onlySaves: true, // put off, the legs after go on with what there is
            spells: false, // the loop's own casts are its trips
            prep: [
                // a trip a kill cut off is gone on with from where the bot stands
                ...outOfDungeon(v => lawsMade(v) || tripUnderWay(v)),
                {
                    name: 'laws-talisman',
                    plan: 'body-talisman',
                    until: v => lawsMade(v) || owned(v, 'Body talisman') > 0,
                    maxTicks: 6_000,
                },
            ],
            until: lawsMade,
            maxTicks: 20_000, // played 6,901 from Runecraft 1 with no Law at all
        },
        {
            // Only once a death has taken the last one: Lost City leaves two spares in the bank.
            name: 'dramen-staff',
            plan: 'recut-dramen',
            spells: LEFT,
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
            spells: LEFT,
            until: v => v.level('Slayer') >= 2 || !poisonWanted(v),
            maxTicks: 1_000,
        },
        {
            // Beside the Shantay passes' shop, then on to Zanaris, where Chaeldar is.
            name: 'power-amulet',
            plan: 'power-amulet',
            coins: 100,
            spells: LEFT,
            prep: [
                runeKit,
                // slayer-laws took it off for the monk of Entrana, and the Otherworldly beings hit
                {
                    name: 'amulet-armour',
                    task: bank,
                    params: { kit: ARMOUR.map(item => ({ item, optional: true })) },
                    until: v => !strippedForLaws(v) || ARMOUR.every(a => v.held(a) > 0 || !v.bank(a)),
                    maxTicks: 800,
                },
                ...wearPreps(ARMOUR, () => v => !strippedForLaws(v)),
            ],
            // Wanted only while the pieces are owned: the fights go on without it.
            until: v => slayerDone(v) || !amuletWanted(v),
            maxTicks: 6_000, // the Cosmic rune is a 5/128 drop: about 900 on average
        },
        {
            name: 'slayer-99',
            plan: 'slayer-chaeldar',
            spends: 43_000,
            // its herbs are what part 9 brews, and its bones are buried before the Bone Yard tops Prayer up
            trains: ['Slayer', 'Attack', 'Strength', 'Defence', 'Hitpoints', 'Herblore', 'Prayer'],
            spells: false, // its walks say themselves which cast
            // the Magic and Herblore parts leave a staff wielded and the sword banked
            prep: [
                {
                    // The sword may already be held, which skips fetch-weapon: the pack is banked here, so the gem
                    // purchase and the first task start with room. The coins too: a death with all of them in the
                    // pack left none for the gem that names the live task, and Chaeldar gives no other. The plan
                    // fetches what a buy, a fare or a fee takes.
                    name: 'bank-pack',
                    task: bank,
                    params: { depositAllExcept: [SLAYER_WEAPON] },
                    until: v =>
                        (findSkill(v.state, 'Slayer')?.baseLevel ?? 1) >= 2 ||
                        v.state.inventory.every(i => i.name === toKeep(SLAYER_WEAPON, v)),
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
                            { item: SLAYER_WEAPON },
                            ...ARMOUR.map(item => ({ item, optional: true })),
                            ...SLAYER_KIT.map(a => ({ item: `^${a}$`, optional: true })),
                        ],
                    },
                    until: v =>
                        v.held(SLAYER_WEAPON) > 0 &&
                        ARMOUR.every(a => v.held(a) > 0 || v.bank(a) === 0) &&
                        SLAYER_KIT.every(a => v.held(a) > 0 || (v.bank(a) ?? 0) === 0),
                    maxTicks: 3_000,
                },
                // Not on a restart mid-block: the plan puts the kit back itself, and here it would take a bow or the
                // Nose peg off in front of the monsters they are for.
                wieldPrep(SLAYER_WEAPON, slayerBegun),
                ...wearPreps(ARMOUR, slot => (slot === 'head' ? slayerBegun : undefined)),
            ],
            until: slayerDone,
            maxTicks: 250_000, // model about 100,000 (conductor/docs/slayer-rate.md)
        },
        // Only for an account that lost its Druid pouch (part 5): the ghasts have trained Ranged otherwise. After Slayer, whose
        // Hitpoints and Defence make the dragons' hits small, and before the Bone Yard, as the plan buries their bones.
        {
            name: 'ranged-dragons',
            plan: 'ranged-dragons',
            spends: 11_000,
            spells: false, // not played yet with casts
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
            spends: 30, // the Harpoon
            spells: false, // Wilderness laps and a death's way back
            // the last Slayer kill can be where the plan's walk to Edgeville does not start
            prep: [...outOfDungeon(v => prayerDone(v) || atGhasts(v)), YARD_FOOD],
            restartsOnDeath: 3,
            onlySaves: true, // put off, it leaves the ghasts to be played
            until: prayerDone,
            // other players take the bones: ghast-prayer does the rest
            deadEnds: ['crowded'],
            standIn: 'ghast-prayer',
            // 17,048 measured from Prayer 89. An account that cannot hunt the ghasts stays with whoever comes: about 62,000 with two
            // others there all along.
            maxTicks: 70_000,
        },
        // Met, but where other players had the Bone Yard. A restart in the middle of it goes on
        // here, and the yard is not asked again until Prayer is done (`standIn`). A death costs the pouch,
        // which nobody gives again; the plan takes one of its charges with it and leaves the rest banked, so it is started again.
        {
            name: 'ghast-prayer',
            plan: 'ghast-prayer',
            spends: v => 30 + arrowCoins(v), // the Harpoon; arrows only below Ranged 99, with none left
            prep: [
                {
                    name: 'ghast-food',
                    plan: 'ghast-food',
                    until: v => prayerDone(v) || ownedHp(v, GOUTWEED_EATEN) >= ghastHp(v),
                    maxTicks: 6_000,
                },
            ],
            restartsOnDeath: 2,
            until: prayerDone,
            maxTicks: 35_000, // 17,042 measured from Prayer 92
        },
    ],
});
