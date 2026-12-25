// Fresh Iron Man, part 3 (legs 11-19): Agility 99, the quest sweep and Crafting 80. A maxTicks is only
// a safety stop: at least twice the leg's estimate (speedrun-route.md) and above what fresh accounts have measured.
import { PLAIN_FOOD } from '@conductor/lib/food';
import { WILDERNESS } from '@conductor/actions/courses';
import { exact, PICKAXE } from '@conductor/lib/intents';
import type { PlanView } from '@conductor/lib/plan';
import { owned } from '@conductor/plans/lib/ironman';
import { COINS_PREP, defineRoute } from '@conductor/lib/route';
import { isInWilderness } from '@conductor/lib/wilderness';
import { FERRIES, JUNGLE_COINS } from '@conductor/plans/jungle-potion';
import { errandsDo, errandsDone } from '@conductor/plans/gnome-errands';
import { shantayCoins, shantayDone } from '@conductor/plans/shantay-shopping';
import { against, weaponPreps } from '@conductor/plans/lib/weapon';
import { begun, onKaramja } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

/** Priest in Peril's coins, and jungle-potion's: no bank stop lies between the two. */
const PRIEST_COINS = 300 + JUNGLE_COINS;
/** A Pot and a Bronze pickaxe cost a coin or a few: the coins Priest in Peril asks of its leg. */
const BUY_COINS = 10;
/**
 * Priest in Peril starts with a Pot, the tutorial's one, and mines its essence with a pickaxe: a death may have taken
 * either, and no bank then holds another. `held` and `bank` of PICKAXE count only one the account can use.
 */
const noPotNeeded = (v: PlanView) => begun(v, 'priestperil') || owned(v, 'Pot') > 0;
const noPickaxeNeeded = (v: PlanView) => begun(v, 'priestperil') || v.held(PICKAXE) > 0 || (v.bank(PICKAXE) ?? 0) > 0;
/** A slot for each of the two still to buy. */
const toBuy = (v: PlanView) => Number(!noPotNeeded(v)) + Number(!noPickaxeNeeded(v));
/** The yews' 228 strings, the Magic shortbow's 2, and the rest for fletch-arrows' willows should Hickton be short. */
const STRINGS = 310;
/** The strings banked and the glass's Crafting 46, or the fletching that uses them begun. */
const stringsDone = (v: PlanView) =>
    v.level('Fletching') > 1 ||
    v.level('Crafting') >= 80 ||
    (owned(v, 'Bow string') >= STRINGS && v.level('Crafting') >= 46);

export default defineRoute({
    name: 'ironman-3-quests-crafting',
    spells: true,
    legs: [
        // est 10,740, measured 7,961. Not done while inside the course's compound, where only the plan knows the way out.
        {
            name: 'agility-99',
            plan: 'agility-99',
            // draws back at its end what it banked, and casts nothing: without this a refused leg held Herblore and Slayer up
            doesWithout: ['Law rune'],
            until: v => v.level('Agility') >= 99 && !WILDERNESS.closed?.holds({ x: v.x, z: v.z, level: v.floor }),
            maxTicks: 22_000,
        },
        {
            name: 'rune-mysteries',
            plan: 'rune-mysteries',
            // the Waterfall's Earth runes at an emptied shelf
            coins: v => (begun(v, 'runemysteries') ? 0 : 150),
            // agility-99 ends in Edgeville; a run cut short at 99 can leave the bot in the Wilderness, where
            // rune-mysteries' walk is interrupted
            prep: [
                {
                    name: 'leave-wilderness',
                    task: travel,
                    params: { to: { x: 3094, z: 3492 }, wilderness: true, tolerance: 4, flee: true },
                    until: v => !isInWilderness(v.floor, v.x, v.z),
                    maxTicks: 1_500,
                },
                COINS_PREP,
            ],
            until: v => v.questDone('runemysteries'),
            maxTicks: 3_000, // est 800, measured 1,023-1,931
        },
        // between the Wizards' Tower and the Varrock bank
        {
            name: 'shantay-shopping',
            plan: 'shantay-shopping',
            trains: ['Smithing'],
            coins: shantayCoins,
            until: v => begun(v, 'priestperil') || shantayDone(v),
            // the passes others left: only Slayer's Kalphites take them
            enough: v => shantayDone(v, 0),
            maxTicks: 2_500, // a Hammer may be waited for 1,000
        },
        {
            name: 'priest-in-peril',
            plan: 'priest-in-peril',
            coins: v => (begun(v, 'priestperil') ? 0 : BUY_COINS),
            prep: [
                {
                    name: 'kit-coins',
                    task: bank,
                    params: {
                        depositAllExcept: ['Coins', 'Law rune', 'Air rune', 'Fire rune'],
                        withdraw: [{ item: 'Coins', count: BUY_COINS, upTo: true }],
                    },
                    until: v => toBuy(v) === 0 || (v.inv('Coins') >= BUY_COINS && v.free >= toBuy(v)),
                    maxTicks: 800,
                },
                // Lumbridge's Bob is on the way to Varrock's general store
                {
                    name: 'pickaxe-again',
                    task: shop,
                    params: {
                        npc: 'Bob',
                        at: { x: 3231, z: 3203, level: 0 },
                        buy: [
                            {
                                item: exact('Bronze pickaxe', 'the cheapest Bob sells, and any level mines with it'),
                                count: 1,
                            },
                        ],
                    },
                    until: noPickaxeNeeded,
                    maxTicks: 1_500,
                },
                {
                    name: 'pot-again',
                    task: shop,
                    params: {
                        npc: 'Shop keeper',
                        at: { x: 3218, z: 3413, level: 0 },
                        buy: [{ item: 'Pot', count: 1 }],
                    },
                    until: noPotNeeded,
                    maxTicks: 1_500,
                },
                {
                    name: 'priest-kit',
                    task: bank,
                    params: {
                        depositAllExcept: ['Coins', 'Law rune', 'Air rune', 'Fire rune'],
                        kit: [{ item: PICKAXE }],
                        withdraw: [
                            { item: 'Pot', count: 1 },
                            { item: 'Coins', count: PRIEST_COINS, upTo: true },
                            { fill: PLAIN_FOOD, count: 10 },
                        ],
                    },
                    // not once the quest has begun: the kit run banks the quest's keys and buckets
                    until: v =>
                        begun(v, 'priestperil') ||
                        (v.inv('Pot') > 0 &&
                            v.held(PICKAXE) > 0 &&
                            v.inv('Coins') >= Math.min(PRIEST_COINS, owned(v, 'Coins')) &&
                            v.inv(PLAIN_FOOD) >= 10),
                },
                ...weaponPreps('priestperil', against('priestperilguarddog', { rested: true })),
            ],
            until: v => v.questDone('priestperil'),
            maxTicks: 6_000, // est 1,800, measured 2,998
        },
        { name: 'druidic-ritual', plan: 'druidic-ritual', coins: 0, until: v => v.questDone('druid'), maxTicks: 3_000 }, // est 1,350
        // after the Attack training: at combat 64 or lower the Tribesmen there hunt and poison the bot (learnings/hazards.md)
        {
            name: 'jungle-potion',
            plan: 'jungle-potion',
            // on the island the way home is the ferry's to pay (karamja-home); the cures and vial are bought on the first way through
            coins: v => (onKaramja(v) ? 0 : begun(v, 'junglepotion') ? FERRIES : JUNGLE_COINS),
            until: v => v.questDone('junglepotion'),
            maxTicks: 2_500, // est 985
        },
        {
            name: 'observatory',
            plan: 'observatory',
            skip: 'plank, bronze bar and molten glass have no iron-man source in any plan (observatory-start save only)',
            until: v => v.questDone('itgronigen'),
        },
        // Murder Mystery is left out: 1,093 ticks for 35k Crafting XP that flax pays in 543, and it unlocks nothing.
        {
            name: 'crafting80',
            plan: 'crafting80',
            trains: ['Crafting'],
            // the shears
            coins: v => (v.level('Crafting') >= 10 ? 0 : 10),
            // jungle-potion ends on Karamja: take the ferry home first
            prep: [
                {
                    name: 'ferry-home',
                    plan: 'karamja-home',
                    until: v => stringsDone(v) || !onKaramja(v),
                    maxTicks: 1_500,
                },
            ],
            until: stringsDone,
            maxTicks: 20_000, // est 4,000: stops at the strings, not at Crafting 80
        },
        // from the Stronghold's flax by Funch and Ardougne
        {
            name: 'gnome-errands',
            plan: 'gnome-errands',
            coins: 50,
            spends: 40, // the Blurberry special
            // Eadgar's Ruse and Plague City use them up
            until: v => begun(v, 'eadgar') || begun(v, 'elena') || errandsDone(v),
            // without Funch's Vodka: only Eadgar's Ruse takes the parrot
            enough: errandsDo,
            maxTicks: 2_000,
        },
    ],
});
