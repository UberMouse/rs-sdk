// Fresh Iron Man, part 4 (legs 7 and 20-28): Firemaking and Woodcutting 99,
// the unlock quests, Fletching 99 and the route's coins on alched
// yews, a Magic shortbow, Nature Spirit's Silver bar and the Dragon dagger. Each leg's ticks are from the route doc; maxTicks is about twice that.
import { STAFF_COINS, staffOwned } from '@conductor/plans/lib/zaff';
import { stowDue } from '@conductor/plans/guild-runes-bows';
import { lawTooDear, TELEPORT_ERRAND, TELEPORT_VISIT, teleportRunesDone } from '@conductor/plans/guild-runes-teleport';
import { earlyVisitPays } from '@conductor/plans/guild-runes-early';
import { FIRST_VISIT, firstVisitMade } from '@conductor/plans/guild-runes-ironman';
import { runesCostEmpty } from '@conductor/plans/lib/guild-runes';
import { MAGIC_COINS, magicPaid } from '@conductor/plans/magic-blast-giants';
import { kitCoins } from '@conductor/plans/magic-kit';
import { inRoom, kitReady } from '@conductor/plans/magic-paladins';
import { OPENING_COINS } from '@conductor/plans/knight-coins-opening';
import { planeOf } from '@conductor/lib/connectors';
import { exact, PICKAXE, tiers } from '@conductor/lib/intents';
import { inZanaris } from '@conductor/lib/slayer/rules';
import { isTeleportRune, TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { begun } from '@conductor/plans/lib/view';
import { against, SLASHES, STRONG_WEAPON, weaponPreps } from '@conductor/plans/lib/weapon';
import {
    IRONMAN_HP,
    magicSmithingDone,
    MELEE_WEAPON,
    owned,
    YEW_BOWS,
    yewFiresShort,
} from '@conductor/plans/lib/ironman';
import { FIRE_COINS, firesDo } from '@conductor/plans/zaff-fire';
import { tipsBought } from '@conductor/plans/fletch-arrows';
import { inWorkshop } from '@conductor/plans/elemental-workshop';
import { ewPrepDone } from '@conductor/plans/ew-prep';
import { takeTreeKit, TREE_KIT, treeKitHeld } from '@conductor/plans/knife-prep';
import { IRONMAN_COINS } from '@conductor/plans/knight-coins';
import { PLAGUE_KIT, plagueKitHeld } from '@conductor/plans/plague-kit';
import { inWild, mainland } from '@conductor/plans/lost-city';
import { yewsDone } from '@conductor/plans/yew-alch';
import { AXE_COINS, axeForYews } from '@conductor/plans/fm-wc-99';
import { axeSettled, naturesBought, lawsBought } from '@conductor/plans/yew-kit';
import bank from '@conductor/tasks/bank';
import interact from '@conductor/tasks/interact';
import travel from '@conductor/tasks/travel';
import { bankHp, FOODS, PLAIN_FOOD, PLAIN_FOODS } from '@conductor/lib/food';
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { sickleGot } from '@conductor/routes/ironman-5-ranged-prayer';
import {
    BREAD,
    EXCALIBUR,
    IRON_ARROW,
    MAGIC_SHORTBOW,
    REDBERRY_PIE,
    STARTER_BOW,
    STEEL_ARROW,
    YEW_LONGBOW,
} from '@conductor/plans/lib/named';

/** Plague City's reward, which teaches the Ardougne Teleport. */
const SCROLL = 'A magic scroll';

const bankOf = (v: PlanView, item: string) => v.bank(item) ?? 0;
/**
 * What the Silver bar and Lost City may have taken of the coins and fish counted before them (two packs of 22 fish, one
 * lost to a death): a restart in the quest, whose dungeon has one way out, does not go back to earn or catch them.
 */
const SPENT_SINCE = { coins: 2_000, hp: 2 * 22 * 20 };
/** On Entrana, in its dungeon or in the Wilderness past it: only the quest's own plan finds the way out. */
const cutOffByQuest = (v: PlanView) => begun(v, 'zanaris') && !v.questDone('zanaris') && !mainland(v);
/**
 * knight-coins is done. Coins held and banked both count; the weapon's price held with the Dramen staff past Zanaris's sturdy
 * door (z > 9000) shows the sword buy has begun.
 */
const knightsPaid = (v: PlanView): boolean =>
    cutOffByQuest(v) ||
    bankOf(v, 'Coins') + v.inv('Coins') >= IRONMAN_COINS - (begun(v, 'zanaris') ? SPENT_SINCE.coins : 0) ||
    (v.z > 9_000 && v.inv('Coins') >= MELEE_WEAPON.price && v.held('Dramen staff') > 0) ||
    haveWeapon(v);
const haveWeapon = (v: PlanView) => v.held(STRONG_WEAPON) + (v.bank(STRONG_WEAPON) ?? 0) > 0;
// `held` skips an unstrung bow, which shares the strung one's name.
const strungMagicBow = (v: PlanView) => v.held(/^magic shortbow$/i) > 0;

/** What knights-sword's clear-pack leaves in the pack: the kit, and whatever ks-prep has made so far (it withdraws none). */
const KS_KEPT = [
    'Coins',
    ...tiers(PLAIN_FOOD),
    ...tiers(PICKAXE),
    'Tin ore',
    'Copper ore',
    'Bronze bar',
    'Clay',
    'Soft clay',
    'Iron ore',
    'Iron bar',
    'Bucket',
    'Jug',
    'Bucket of water',
    'Jug of water',
    'Pot',
    'Pot of flour',
    'Redberries',
    'Pie dish',
    'Unfired pie dish',
    'Pastry dough',
    'Pie shell',
    'Uncooked berry pie',
    REDBERRY_PIE,
    // for elemental-workshop (ks-prep buys them beside Rimmington's store)
    'Needle',
    'Thread',
    ...TELEPORT_KIT,
];

// A prep's `until` also holds once its quest has begun (or, for merlins-crystal, Excalibur is held): a resume in the
// middle would otherwise bank the quest's items or make again what the quest has used up.
export default defineRoute({
    name: 'ironman-4-unlocks',
    spells: true,
    legs: [
        // Only when part 2's magic leg was put off for want of a staff or Air runes: the yews' Nature runes are behind the
        // Guild's door. Before the coins are made: they would be short of what these spend.
        {
            name: 'magic-kit-late',
            insteadOf: 'magic-kit',
            plan: 'magic-kit',
            coins: kitCoins,
            until: v => v.level('Magic') >= 66 || kitReady(v),
            enough: () => true,
            maxTicks: 1_500,
        },
        {
            name: 'magic-to-66',
            insteadOf: 'magic-to-66-blast',
            plan: 'magic-paladins',
            deadEnds: ['no-cast'],
            standIn: 'magic-to-66-giants',
            restartsOnDeath: 1,
            until: v => v.level('Magic') >= 66 && !inRoom(v),
            maxTicks: 6_000,
        },
        // Only when both rounds of the shops left no way to cast at the Paladins: Mind runes and whatever else Aubury has.
        // With the kit there it counts as done, so a Paladin leg that failed for another reason does not end up here.
        {
            name: 'magic-to-66-giants',
            insteadOf: 'magic-kit-late',
            plan: 'magic-blast-giants',
            coins: v => (v.level('Magic') >= 66 || kitReady(v) || magicPaid(v) ? 0 : MAGIC_COINS),
            until: v => (v.level('Magic') >= 66 || kitReady(v)) && !v.within({ x: 3107, z: 9834, radius: 40 }),
            maxTicks: 14_000,
        },
        // The giants' leg may end with the kit bought and Magic short of 66, and a leg passed over is not looked at again.
        {
            name: 'magic-to-66-rest',
            insteadOf: 'magic-to-66',
            plan: 'magic-paladins',
            deadEnds: ['no-cast'],
            restartsOnDeath: 1,
            until: v => v.level('Magic') >= 66 && !inRoom(v),
            maxTicks: 6_000,
        },
        // Part 2's visit, for an account that had not Magic 66 then: a leg passed over is not looked at again in the same run.
        {
            name: 'guild-runes-teleport-late',
            plan: 'guild-runes-bows',
            onlySaves: true,
            // with what is there: stealing for them could cost more than the casts save
            spends: v => runesCostEmpty(v, TELEPORT_VISIT),
            // a purse under one Law rune's price, less what later legs need, buys nothing there
            until: v => !stowDue(v) && (teleportRunesDone(v) || lawTooDear(v)),
            enough: () => true,
            waitFor: v => owned(v, 'Law rune') > 0,
            once: { errand: TELEPORT_ERRAND },
            maxTicks: 3_000,
        },
        // Only when the opening left less than part 4 spends before its yews pay.
        {
            name: 'opening-coins',
            plan: 'knight-coins-opening',
            refills: true,
            // Once a later leg has begun the coins are being spent: a top-up on a restart in a later quest would bank that
            // quest's items.
            until: v =>
                owned(v, 'Coins') >= OPENING_COINS ||
                owned(v, exact('Steel axe', 'fm-wc-99 has bought it: the coins are being spent')) > 0 ||
                v.level('Firemaking') > 1 ||
                begun(v, 'squire') ||
                v.questDone('squire'),
            maxTicks: 8_000, // about 3,400 from 19,500
        },
        {
            name: 'knights-sword',
            plan: 'knights-sword',
            coins: v => (begun(v, 'squire') ? 0 : 100),
            prep: [
                {
                    name: 'clear-pack',
                    task: bank,
                    // the flax and the knights legs banked the teleport runes: this quest and the ones after it cast them
                    params: {
                        depositAllExcept: KS_KEPT,
                        withdraw: TELEPORT_KIT.map(item => ({ item, count: 100_000, upTo: true })),
                    },
                    // only once nothing else is held: an `until` met halfway through a deposit stops the bank run there
                    until: v =>
                        begun(v, 'squire') ||
                        (v.state.inventory.every(i => KS_KEPT.includes(i.name)) &&
                            // a pack ks-prep has filled goes on without them
                            (v.free < TELEPORT_KIT.length || TELEPORT_KIT.every(rune => !v.bank(rune)))),
                    maxTicks: 800,
                },
                {
                    name: 'ks-prep',
                    plan: 'ks-prep',
                    until: v => begun(v, 'squire') || (v.inv(REDBERRY_PIE) > 0 && v.inv('Iron bar') >= 2),
                    maxTicks: 5000,
                },
            ],
            until: v => v.questDone('squire'),
            maxTicks: 4500,
        },
        {
            name: 'elemental-workshop',
            plan: 'elemental-workshop',
            coins: v => (begun(v, 'elemental_workshop') ? 0 : 20),
            prep: [
                // its key is cut with a blade: only an account that comes without one goes for it here
                ...weaponPreps('elemental_workshop', against('elemental_earth', { where: SLASHES })),
                {
                    name: 'ew-prep',
                    plan: 'ew-prep',
                    // again after a death in the quest, which takes the tools with the key they are needed for
                    until: v =>
                        v.questDone('elemental_workshop') ||
                        ewPrepDone(v) ||
                        (begun(v, 'elemental_workshop') &&
                            (inWorkshop(v) || v.inv('Battered key') > 0 || v.inv('Elemental metal') > 0)),
                    // some 600 alone, 1,279 among twelve others at the coal (public server, 2026-12-23)
                    maxTicks: 3_000,
                },
            ],
            until: v => v.questDone('elemental_workshop'),
            maxTicks: 1_735,
        },
        {
            name: 'merlins-crystal',
            plan: 'merlins-crystal',
            coins: v => (v.held(EXCALIBUR) > 0 ? 0 : 30),
            prep: [
                {
                    name: 'merlins-prep',
                    plan: 'merlins-prep',
                    until: v =>
                        v.questDone('arthur') ||
                        v.held(EXCALIBUR) > 0 ||
                        (v.inv(BREAD) > 0 && v.inv('Tinderbox') > 0 && v.inv('Bucket') > 0 && v.inv(PLAIN_FOOD) >= 8),
                    maxTicks: 1500,
                },
            ],
            until: v => v.questDone('arthur'),
            maxTicks: 4000,
        },
        {
            name: 'holy-grail',
            plan: 'holy-grail',
            // four fares, two once it has begun, and the Lady's price for a sword a death took
            coins: v =>
                (begun(v, 'grail') ? 60 : 300) +
                (begun(v, 'grail') && owned(v, EXCALIBUR) + v.worn(EXCALIBUR) === 0 ? 500 : 0),
            prep: [
                {
                    name: 'grail-prep',
                    plan: 'grail-prep',
                    until: v =>
                        begun(v, 'grail') ||
                        (v.state.equipment.length === 0 &&
                            v.state.inventory.filter(i => !isTeleportRune(i.name)).length === 1 &&
                            v.inv('Coins') <= 300 &&
                            v.inv('Coins') >= 290),
                    maxTicks: 1000,
                },
            ],
            until: v => v.questDone('grail'),
            maxTicks: 4000,
        },
        // On the way from Port Sarim to Seers: the axe's ore at Ardougne, the runes at Yanille
        {
            name: 'yew-kit',
            plan: 'yew-kit',
            spends: 76_000,
            // the axe's: a death since the shopping took the only one
            prep: [
                {
                    name: 'yew-hammer',
                    plan: 'hammer-prep',
                    until: v => axeSettled(v) || owned(v, 'Hammer') > 0,
                    maxTicks: 1_500,
                },
            ],
            // yews already made need no kit, whatever became of the axe or the runes
            until: v => yewsDone(v, 99, YEW_BOWS) || (axeSettled(v) && naturesBought(v) && lawsBought(v)),
            // a short shelf: the bows its natures cover are alched, and the knights make up the coins
            enough: axeSettled,
            // others kept the castle chest: fm-wc-99 buys a Steel axe, which the yews are cut with too
            deadEnds: ['chest-camped'],
            standIn: 'fm-wc-99',
            maxTicks: 4_000,
        },
        // at Seers, with yew-kit's Adamant axe; else at Draynor with a Steel one from Bob
        {
            name: 'fm-wc-99',
            plan: 'fm-wc-99',
            trains: ['Firemaking', 'Woodcutting'],
            doesWithout: ['Herblore'],
            // Bob's Steel axe, when yew-kit made none: its runes may have taken the whole purse
            coins: v => (v.level('Firemaking') >= 99 || axeForYews(v) ? 0 : AXE_COINS),
            spends: 48,
            // Woodcutting is not asked for: what the willows leave short of 99, about 50 yew logs, comes with the yews.
            until: v => v.level('Firemaking') >= 99,
            maxTicks: 16000,
        },
        // Arrows on Hickton's tips at Catherby, Fletching 1 to 70 in about 1,020 ticks; its Steel arrows are the ghasts'
        // (part 5), and willows make up what a short shop or purse leaves
        {
            name: 'fletch-arrows',
            plan: 'fletch-arrows',
            // with less it is some thousand ticks of willows, and no Steel arrows for the ghasts; under what yew-kit leaves, so
            // only a purse lost since is earned again
            // Paid once the tips are there: only Hickton's Shortbow and Iron arrows come after them, which ranged-prep buys
            // else. A death takes tips, arrows and purse together, so the coins are earned again: without any, the plan is
            // refused at its first shop, and the willows from a low level cost more.
            coins: v => (v.level('Fletching') >= 70 || tipsBought(v) ? 0 : 20_000),
            spends: 45_000,
            until: v => v.level('Fletching') >= 70,
            maxTicks: 6_000,
        },
        // Only when Zaff's shelf was bare, or the coins short, at the Magic leg. The air one waits for part 7.
        {
            name: 'zaff-fire',
            plan: 'zaff-fire',
            coins: v => (yewFiresShort(v) === 0 ? 0 : STAFF_COINS),
            spends: FIRE_COINS,
            // met too once yew-alch, the last leg that needs the staff, has nothing left to do
            until: v =>
                staffOwned(v, 'Staff of fire') > 0 ||
                yewFiresShort(v) === 0 ||
                (yewsDone(v, 99, YEW_BOWS) && v.level('Woodcutting') >= 99),
            enough: firesDo,
            maxTicks: 3_000,
        },
        {
            name: 'yew-alch',
            plan: 'yew-alch-ironman',
            until: v => yewsDone(v, 99, YEW_BOWS) && v.level('Woodcutting') >= 99,
            maxTicks: 45_000,
        },
        // The Magic trees stand by Seers, on from the yews at Catherby: the bow and the bar come before Lost City, so that
        // the bot goes to Zanaris once.
        {
            name: 'ranged-bow',
            plan: 'ranged-bow',
            spends: 40, // the Knife
            // an unstrung Magic shortbow may be held already: fetch a Bow string so cut-and-string can finish it
            prep: [
                {
                    // the plan has to find one banked, and a death takes the one carried
                    name: 'bow-knife',
                    plan: 'knife-prep',
                    until: v => strungMagicBow(v) || owned(v, 'Knife') > 0,
                    maxTicks: 1_500,
                },
                {
                    name: 'bow-string',
                    task: bank,
                    params: {
                        area: { x: 2726, z: 3495, radius: 3 },
                        depositAllExcept: [
                            'Dusty key',
                            // the bow's tools, which Lost City's leprechaun tree and branch take next
                            ...TREE_KIT,
                            ...FOODS,
                            MAGIC_SHORTBOW,
                            STARTER_BOW,
                            IRON_ARROW,
                            STEEL_ARROW,
                        ],
                        withdraw: [
                            { item: 'Bow string', count: 2, upTo: true },
                            ...takeTreeKit,
                            // the Silver bar's
                            { item: 'Coins', count: 1_000, upTo: true },
                        ],
                    },
                    until: v => v.inv('Bow string') > 0 || strungMagicBow(v),
                    maxTicks: 1_500,
                },
            ],
            // banked by the legs after this one, which keep no bow: a restart there makes no second one
            until: v => v.level('Ranged') >= 99 || strungMagicBow(v) || bankOf(v, MAGIC_SHORTBOW) > 0,
            maxTicks: 4_000, // est 1,500
        },
        {
            name: 'knight-coins',
            plan: 'knight-coins',
            // alchs longbows in the stuns, when it has all it takes
            doesWithout: ['Staff of fire', 'Nature rune', 'longbow', YEW_LONGBOW],
            refills: true,
            topsUp: 'yew-alch',
            until: knightsPaid,
            // what the legs after it have bought is not earned again
            once: { errand: 'knight-coins', made: knightsPaid },
            maxTicks: 10_000, // met when the yews made their 183k; 11.5 coins a tick for what they left short
        },
        // Nature Spirit's sickle: a bought bar, or one mined and smelted when the shelf is empty, cast at Ardougne with
        // shantay-shopping's mould.
        // Without the mould the quest's plan makes it at Al Kharid.
        {
            name: 'silver-bar',
            plan: 'silver-bar',
            coins: 200,
            until: v => sickleGot(v) || (owned(v, 'Silver bar') > 0 && owned(v, 'Sickle mould') === 0),
            // no sickle of it here: the quest's plan makes one
            enough: v => owned(v, 'Silver bar') > 0,
            maxTicks: 4_000, // 270 with the ore mined; an account that cannot mine waits for the shelf's one bar, back in 1,000
        },
        // Plague City, for the Ardougne Teleport: here the bot is in Ardougne and all it takes is banked (736 ticks in all,
        // 1,399 in part 9). The two Herblore legs then buy their Vials filled at Aemad's instead of walking 21 times to
        // Taverley, and the walks to Ardougne cast.
        {
            name: 'plague-kit',
            plan: 'plague-kit',
            coins: 200,
            until: v => begun(v, 'elena') || plagueKitHeld(v),
            maxTicks: 4_000,
        },
        {
            name: 'plague-city',
            plan: 'plague-city',
            prep: [
                {
                    name: 'to-east-ardougne',
                    task: travel,
                    params: { to: { x: 2575, z: 3333, level: 0 }, tolerance: 8 },
                    until: v => begun(v, 'elena') || v.within({ x: 2575, z: 3333, radius: 100 }),
                    maxTicks: 2_000,
                },
            ],
            // plague-kit buys it before the quest begins; after that only what is owned no more
            spends: v => (begun(v, 'elena') && Object.entries(PLAGUE_KIT).some(([i, n]) => owned(v, i) < n) ? 200 : 0),
            until: v => v.questDone('elena'),
            maxTicks: 5_000, // measured 1,038 with the berries still to fetch (c6fresh1)
        },
        {
            name: 'read-scroll',
            task: interact,
            params: { target: 'item', name: `^${SCROLL}$`, option: 'Read' },
            until: v => v.questDone('elena') && v.inv(SCROLL) === 0,
            maxTicks: 200, // measured 13
        },
        {
            name: 'food-stock',
            plan: 'food-stock',
            spends: 30, // the Harpoon
            doesWithout: ['Logs'], // for tick-3 fishing, when there are any
            // eaten from here on: the Dragon dagger, the Dusty key or Ranged 40 show the later legs began
            until: v =>
                cutOffByQuest(v) ||
                bankHp(v, PLAIN_FOODS) >= IRONMAN_HP - (begun(v, 'zanaris') ? SPENT_SINCE.hp : 0) ||
                haveWeapon(v) ||
                v.level('Ranged') >= 40,
            maxTicks: 6_000, // about 30 ticks a fish caught, under 5 a fish only cooked
        },
        // Part 6's Guild visit, made here first: a shelf others have swept has the time up to there to fill, and that visit
        // (leg guild-runes) goes for the rest. After the scroll and the fish: Lost City begins with a cast to Lumbridge, which
        // goes from the Guild as well, so there is no way back.
        {
            name: 'guild-runes-early',
            plan: 'guild-runes-early',
            onlySaves: true,
            spends: v => runesCostEmpty(v, FIRST_VISIT),
            // Not once Lost City has begun: the shelf's next look is part 6's.
            until: v => begun(v, 'zanaris') || magicSmithingDone(v) || firstVisitMade(v) || !earlyVisitPays(v),
            // whatever the shelf had, and no wait for more
            enough: () => true,
            once: { errand: 'early-guild-runes' },
            maxTicks: 2_000,
        },
        {
            name: 'lost-city',
            plan: 'lost-city',
            spends: 700,
            prep: [
                {
                    name: 'knife-prep',
                    plan: 'knife-prep',
                    until: v => begun(v, 'zanaris') || treeKitHeld(v),
                    maxTicks: 1500,
                },
            ],
            until: v => v.questDone('zanaris'),
            maxTicks: 6000,
        },
        // Lost City ends in Zanaris: its bank has the dagger's coins and Diamond, so neither goes through the quest.
        {
            name: 'buy-dragon-dagger',
            plan: 'buy-dragon-dagger',
            coins: MELEE_WEAPON.coins,
            waits: 2, // the third look takes the longsword beside it: put off here, the leg has paid the door man's Diamond for nothing
            prep: [
                {
                    // the way into Zanaris: a death on the way there takes those Lost City cut
                    name: 'dagger-staff',
                    plan: 'recut-dramen',
                    until: v =>
                        haveWeapon(v) ||
                        inZanaris(v) ||
                        (v.held('Dramen staff') + (v.bank('Dramen staff') ?? 0) > 0 &&
                            !inWild(v) &&
                            planeOf(v.floor, v.x, v.z) !== '0u-entrana-dungeon'),
                    maxTicks: 3_000,
                },
            ],
            until: haveWeapon,
            maxTicks: 4_000, // est 150
        },
    ],
});
