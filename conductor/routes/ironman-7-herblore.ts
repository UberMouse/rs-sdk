// Fresh Iron Man, part 7: Herblore on goutweed herbs (plans/goutweed-potions-slayer.ts), as far as the herbs Slayer drops do
// not take it; part 9 brews those to 99. That needs Eadgar's Ruse (so Death Plateau and Troll Stronghold), Magic 61,
// Hitpoints 85, Defence 85 and Prayer 37, all of which the parts before give.
import { stealHp } from '@conductor/plans/goutweed-food';
import { defineRoute } from '@conductor/lib/route';
import { STAFF_COINS, staffOwned } from '@conductor/plans/lib/zaff';
import { begun } from '@conductor/plans/lib/view';
import { dkReady } from '@conductor/plans/dk-prep';
import { inCell } from '@conductor/plans/dusty-key';
import { fishPattern, foodOf, ownedHp } from '@conductor/lib/food';
import {
    ARMOUR,
    belowGoutweed,
    forHerblore,
    GOUTWEED_EATEN,
    GOUTWEED_MIN_HEAL,
    goutweedFish,
    goutweedTripOwned,
    owned,
    PESTLE,
} from '@conductor/plans/lib/ironman';
import { north } from '@conductor/plans/lib/goutweed-places';
import { outOfDungeon } from '@conductor/plans/lib/out-of-dungeon';
import { LEAVES, shoppingCoins } from '@conductor/plans/lib/goutweed-brewing';
import { BREWED } from '@conductor/plans/lib/goutweed-shops';
import { midTrip } from '@conductor/plans/lib/goutweed-trips';
import { leftToSlayer } from '@conductor/plans/goutweed-potions-slayer';
import { NO_LAW_TRIP, tripUnderWay } from '@conductor/plans/body-runecraft';
import { lawsForHerblore } from '@conductor/plans/own-laws';
import type { PlanView } from '@conductor/lib/plan';
import { wearPreps } from '@conductor/plans/lib/weapon';
import { toKeep } from '@conductor/lib/intents';
import { hasGoodPick, hasRunePick, PICK_PRICE } from '@conductor/plans/buy-pickaxe';
import { VIAL_POOL } from '@conductor/plans/lib/shelves';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';
import { CLIMBING_BOOTS } from '@conductor/plans/lib/named';

/** Cleaned herbs of one goutweed trip: the quests before leave no such heap, and other loot is banked unidentified. */
const TRIP_LEAVES = 9;
/**
 * Goutweed-potions brews and banks potions, and buys Vials by the hundred: more than a pool of them (jungle-potion's,
 * filled up by mortton-temple) comes from no plan before it. At bare shelves it has neither, but the herbs it could not brew.
 */
const potionsBegun = (v: PlanView) =>
    owned(v, 'Vial of water') + owned(v, 'Vial') > VIAL_POOL ||
    BREWED.some(p => owned(v, p) > 0) ||
    LEAVES.reduce((n, leaf) => n + owned(v, leaf), 0) >= TRIP_LEAVES;
/** The fish the Troll Stronghold fights and climb are given (plans/troll-stronghold.ts `supplies`). */
const TROLL_FISH = 20;

/** What the troll quests' walks leave of the runes part 6 bought. */
const LEFT = { keep: [forHerblore] };

/** The Law runes goutweed-potions does not start without (its `bankNeeds`). */
const TRIP_LAWS = 3;
/** Herblore needs no Law rune made for it now: it has enough, is under way up north, or is left to part 9. */
const lawsMade = (v: PlanView) => leftToSlayer(v) || belowGoutweed(v) || midTrip(v) || north(v) || lawsForHerblore(v);

export default defineRoute({
    name: 'ironman-7-herblore',
    spells: true,
    legs: [
        {
            name: 'death-plateau',
            plan: 'death-plateau',
            // the bets go by the coins held; most of them come back. A stake lost at the dice is won back with a drink of 30 for
            // Harold and a first bet, until he has paid
            coins: v => (!begun(v, 'death') ? 5_000 : owned(v, 'Iou') + owned(v, 'Combination') > 0 ? 0 : 100),
            wants: ['no-stake'], // not even those: played again once there are coins
            doesWithout: ['Blurberry special'],
            spells: LEFT,
            prep: [
                {
                    name: 'clear-pack',
                    task: bank,
                    // The plan needs the whole pack (it fills 27 slots), and reads its dice stage off the coins held: it starts
                    // with at most its own 5,000 and nothing else. Armour that is banked comes out here, to
                    // be worn for the trolls and the goutweed crossings.
                    params: { depositAllExcept: [], withdraw: ARMOUR },
                    until: v =>
                        begun(v, 'death') ||
                        (v.state.inventory.every(
                            i => i.name === 'Coins' || ARMOUR.some(a => i.name === toKeep(a, v)),
                        ) &&
                            v.inv('Coins') <= 5_000 &&
                            ARMOUR.every(a => v.held(a) > 0 || v.bank(a) === 0)),
                    maxTicks: 3_000,
                },
                ...wearPreps(ARMOUR),
            ],
            until: v => v.questDone('death'),
            maxTicks: 10_000,
        },
        // The quests eat fish and nothing before them fishes: stock the goutweed fish first, which covers them.
        {
            name: 'quest-food',
            plan: 'goutweed-food',
            spends: 30, // the Harpoon
            doesWithout: ['Logs'], // for tick-3 fishing, when there are any
            spells: LEFT,
            // Not mid-quest: the fishing plan would bank what the quest holds. Eadgar's Ruse takes 3 fish.
            until: v =>
                begun(v, 'eadgar') ||
                (begun(v, 'troll') && !v.questDone('troll')) ||
                goutweedFish(v) >= (v.questDone('troll') ? 3 : TROLL_FISH + 3),
            maxTicks: 20_000,
        },
        {
            name: 'troll-stronghold',
            plan: 'troll-stronghold',
            coins: v => (begun(v, 'troll') ? 0 : 100),
            spells: LEFT,
            prep: [
                {
                    name: 'troll-food',
                    // The plan's own supplies take nothing with 20 fish held, so they are all drawn here, strongest first.
                    task: bank,
                    params: {
                        depositAllExcept: ['Coins', ...GOUTWEED_EATEN, CLIMBING_BOOTS],
                        withdraw: [
                            { item: 'Coins', count: 100, upTo: true },
                            { fill: foodOf(GOUTWEED_MIN_HEAL), count: TROLL_FISH },
                        ],
                    },
                    // room for the Climbing boots it buys on the way
                    until: v => begun(v, 'troll') || (v.inv(fishPattern(GOUTWEED_EATEN)) >= TROLL_FISH && v.free >= 3),
                    maxTicks: 3_000,
                },
            ],
            until: v => v.questDone('troll'),
            // the plan's `refit` fetches fish and coins again and goes back up without fighting Dad
            restartsOnDeath: 1,
            maxTicks: 10_000,
        },
        {
            name: 'buy-pestle',
            spells: LEFT,
            task: shop,
            coins: 20,
            params: { npc: 'Jatix', at: { x: 2899, z: 3427, level: 0 }, buy: [{ item: PESTLE, count: 1 }] },
            prep: [
                {
                    name: 'pestle-coins',
                    task: bank,
                    params: { depositAllExcept: ['Coins'], withdraw: [{ item: 'Coins', count: 1000, upTo: true }] },
                    until: v => v.coins >= 100 || owned(v, PESTLE) > 0,
                    maxTicks: 3_000,
                },
            ],
            until: v => owned(v, PESTLE) > 0,
            maxTicks: 2_000,
        },
        {
            // A second look for the Rune one from Taverley, beside Falador, when part 6 got the Adamant one: worth its coins in
            // part 9's essence mine, a tick on each of some 5,400.
            name: 'better-pickaxe',
            plan: 'buy-pickaxe',
            spells: LEFT,
            spends: PICK_PRICE,
            until: v => hasRunePick(v) || begun(v, 'eadgar') || owned(v, 'Coins') < PICK_PRICE,
            enough: hasGoodPick,
            onlySaves: true,
            maxTicks: 2_000,
        },
        {
            name: 'eadgars-ruse',
            plan: 'eadgars-ruse',
            coins: v => (begun(v, 'eadgar') ? 0 : 300),
            spells: LEFT,
            until: v => v.questDone('eadgar'),
            maxTicks: 22_000, // measured ~2,400 with the errand items banked, ~4,500 without
        },
        // again after the quests, which ate from the stock
        {
            name: 'goutweed-food',
            plan: 'goutweed-food',
            spends: 30, // the Harpoon
            doesWithout: ['Logs'], // for tick-3 fishing, when there are any
            spells: LEFT,
            // once the block is under way, a resume fishes again only with less than a trip's fish, and never on a trip
            until: v =>
                leftToSlayer(v) ||
                midTrip(v) ||
                (potionsBegun(v) ? goutweedTripOwned(v) : ownedHp(v, GOUTWEED_EATEN) >= stealHp(v)),
            maxTicks: 20_000,
        },
        // The potion trips' Dusty key (nothing before them uses one), from Velrak in Taverley Dungeon
        {
            name: 'dusty-key',
            plan: 'dusty-key',
            spells: LEFT,
            prep: [
                {
                    name: 'dk-prep',
                    plan: 'dk-prep',
                    until: dkReady,
                    maxTicks: 1_000,
                },
            ],
            until: v => leftToSlayer(v) || (owned(v, 'Dusty key') > 0 && !inCell(v)), // out of Velrak's cell
            maxTicks: 3_500, // est 1,200
        },
        // Only for an account that got none at the Magic leg: the Troll trips' kit needs it.
        {
            name: 'zaff-air',
            plan: 'zaff-air',
            spells: LEFT,
            coins: STAFF_COINS,
            until: v => staffOwned(v, 'Staff of air') > 0 || leftToSlayer(v),
            maxTicks: 3_000,
        },
        // Only when the waits of part 6 left the Guild's Law shelf bare: the Laws are made at the Law altar, which Runecraft
        // would come to in any case.
        {
            name: 'own-laws',
            plan: 'own-laws',
            ifBare: { at: 'guild-runes', item: 'Law rune', begun: tripUnderWay },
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
        // Its runes, Staff of air, Dusty key and coins are in the bank from the parts before (guild-runes, ranged).
        {
            name: 'herblore-to-slayer',
            plan: 'goutweed-potions-slayer',
            // the vials and what its own start asks
            coins: v => (midTrip(v) || north(v) ? 0 : !potionsBegun(v) ? 480 : shoppingCoins(v)),
            spells: false, // it counts its casts itself
            // from a dungeon another leg ended in: the plan knows only its own
            prep: outOfDungeon(v => midTrip(v) || north(v)),
            // Every shelf still short after the waits logged out, or a Guild visit that brought few Law runes: part 9's
            // herblore-99 makes the rest, with a Guild visit of its own
            deadEnds: ['shelf-short', 'no-laws'],
            standIn: 'herblore-99',
            // Below goutweed's levels the Slayer plan says so in the log. Without the Laws its plan asks for at the start, all is
            // left to part 9, whose herblore-99 buys them: held up here, the block's own Guild visit would never come.
            until: v =>
                leftToSlayer(v) || belowGoutweed(v) || (!midTrip(v) && !north(v) && owned(v, 'Law rune') < TRIP_LAWS),
            maxTicks: 120_000,
        },
    ],
});
