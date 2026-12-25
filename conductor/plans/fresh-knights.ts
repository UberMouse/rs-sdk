// The first coins of an account made for one skill: Men in Lumbridge to both ships' fares, over Karamja to Ardougne, and
// there the pockets that pay best at each Thieving level, on food from the baker's stall; last the
// Paladins, for the Chaos runes of the way to Magic 66. No quest and no bank first.
import { definePlan, phase, type PlanDef, type PlanView } from '@conductor/lib/plan';
import { inArdougne, FARES, inEast, inYanilleLand, onIsland } from '@conductor/plans/lib/sail';
import { offEastDecks } from '@conductor/plans/lib/sail-east';
import { sailWest } from '@conductor/plans/lib/sail-west';
import {
    atStall,
    EAST_OF_STALL,
    eatsBelow,
    FILL as TRIP_FOOD,
    knightsOnStallFood,
    stallFood,
    starving,
} from '@conductor/plans/lib/stall-food';
import { STALL_FOOD, TUTORIAL_FOOD, TUTORIAL_GIFTS } from '@conductor/plans/lib/named';
import { flee } from '@conductor/plans/lib/phases';
import { place } from '@conductor/lib/places';
import { KNIGHT_AREA } from '@conductor/plans/lib/knights';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';
import thieving from '@conductor/tasks/thieving';
import wait from '@conductor/tasks/wait';

/** Runes to Magic 66 (about 9,000), the Adamant pickaxe (3,200), the Knight's Sword's errands and the fares back. */
export const FIRST_STOP_COINS = 15_000;
/** Not measured: a pick at a Man pays the same in both towns, so a model without their crowding gives no best level. */
const MEN_TO = 25;
const GUARDS_FROM = 40;
const KNIGHTS_FROM = 55;
/** The two Men in the house west of the south bank. */
const ARDOUGNE_MEN = { x: 2627, z: 3294, radius: 19 };
export const LUMBRIDGE_MEN = { x: 3222, z: 3218, level: 0, radius: 12 };

/**
 * The castle's first floor, five Paladins: 80 coins and two Chaos runes a pocket from Thieving 70. By the coins the Knights
 * pay nearly twice as much, so they are picked for the runes alone, which no shop had on the public server.
 */
const HALL = { x: 2585, z: 3289, radius: 5, level: 1 };
const PALADINS_FROM = 70;
const RUNES_A_POCKET = 2;
const COINS_A_POCKET = 80;
/** A Paladin catches every other try, for 3 of the 10 Hitpoints: about so much food a pocket (computed, one run ate less). */
const FOOD_A_POCKET = 0.45;

/** On the way from the quay to the market. */
export const MIND_BANK = { ...place('bank:ardougne-south-bank').area(3), level: 0 };
/** Below this only the tutorial's Mind runes give Magic XP (plans/jail-magic.ts), and no shop had any. */
export const BOLTS_FROM = 17;

const gifts = (v: PlanView) => TUTORIAL_GIFTS.filter(item => v.inv(item) > 0);
const level = (v: PlanView) => v.level('Thieving');
const food = (v: PlanView) => v.inv(new RegExp(`^(${STALL_FOOD.join('|')})$`, 'i'));
const inCastle = (v: PlanView) => v.within({ ...HALL, radius: 14 });
/** On the ground or upstairs in the castle, not on a ship. */
const working = (v: PlanView) => inArdougne(v) && (v.floor === 0 || inCastle(v));
/** Where Camelot Teleport lands: on this side of White Wolf Mountain, east of what sail.ts calls Ardougne. */
const byCamelot = (v: PlanView) => v.floor === 0 && v.x >= 2740 && v.x < 2820 && v.z > 3400;
const early = (v: PlanView) => working(v) && level(v) < KNIGHTS_FROM;
const nearMarket = (v: PlanView) => v.within(KNIGHT_AREA);

interface Options {
    menTo?: number;
    /** Chaos runes to leave with, from the Paladins; a function gives how many are still to be stolen. */
    chaos?: number | ((v: PlanView) => number);
    /** With so many coins in the pack they go into the bank on the next way to the stall: `coins` is to count those there. */
    bankFrom?: number;
    /** Ends the plan as well: what the coins are for is bought. */
    over?: (v: PlanView) => boolean;
    deadEnds?: PlanDef['deadEnds'];
}

export const freshKnights = (
    /** How many, or by what a look at a shelf found. */
    coins: number | ((v: PlanView) => number),
    name = 'fresh-knights',
    { menTo = MEN_TO, chaos = 0, bankFrom = Infinity, over, deadEnds }: Options = {},
) => {
    /** Ready for the ships: once a fare is paid the rest is still held. */
    const canSail = (v: PlanView) => v.coins >= FARES && level(v) >= menTo;
    const sailing = (v: PlanView) => canSail(v) || onIsland(v) || v.floor === 1;
    const runesLeft = (v: PlanView) =>
        Math.max(0, typeof chaos === 'function' ? chaos(v) : chaos - v.inv('Chaos rune'));
    const target = (v: PlanView) => (typeof coins === 'number' ? coins : coins(v));
    const done = (v: PlanView) => v.coins >= target(v) && runesLeft(v) === 0;
    /** The Knights stop where the Paladins' own coins make up the rest. */
    const knightsDone = (v: PlanView) =>
        level(v) < PALADINS_FROM
            ? done(v)
            : v.coins >= target(v) - Math.ceil(runesLeft(v) / RUNES_A_POCKET) * COINS_A_POCKET;
    const runesDue = (v: PlanView) =>
        working(v) && level(v) >= PALADINS_FROM && runesLeft(v) > 0 && (inCastle(v) || knightsDone(v));
    /** Food for all the pockets left, or what the pack holds: the way back to the stall is some 100 ticks. */
    const hallFood = (v: PlanView) =>
        Math.min(food(v) + v.free, 2 + Math.ceil((runesLeft(v) / RUNES_A_POCKET) * FOOD_A_POCKET));
    const toPaladins = (v: PlanView) =>
        runesDue(v) && (inCastle(v) ? food(v) > 0 : gifts(v).length === 0 && food(v) >= hallFood(v));
    return definePlan({
        name,
        description:
            `A fresh account's first ${typeof coins === 'number' ? `${coins} ` : ''}coins: Men, the ships to Ardougne, Guards, then Knights` +
            (chaos ? `; ${typeof chaos === 'number' ? `${chaos} ` : ''}Chaos runes from the Paladins` : ''),
        // the coins first: the run's watch goes by what an `until` reads first (lib/run-signals.ts goalItems)
        until: over ? v => done(v) || over(v) : done,
        ...(deadEnds && { deadEnds }),
        progress: v => `${v.coins}|${level(v)}|${v.inv('Chaos rune')}`,
        phases: [
            ...(deadEnds
                ? [
                      phase(
                          wait,
                          { ticks: 1 },
                          { name: 'dead-end', when: v => Object.values(deadEnds).some(holds => holds(v)) },
                      ),
                  ]
                : []),
            phase(thieving, v => ({ npc: 'Paladin', area: HALL, food: STALL_FOOD, ...eatsBelow(v, 0.45) }), {
                name: 'paladins',
                when: toPaladins,
                until: v => runesLeft(v) === 0 || food(v) === 0,
                onFail: 'retry',
                maxFails: 8,
                obtains: ['Chaos rune', 'Coins'],
            }),
            phase(items, v => ({ drop: gifts(v).map(item => ({ item: `^${item}$`, count: 1 })) }), {
                name: 'drop-gifts',
                when: v => runesDue(v) && !inCastle(v) && gifts(v).length > 0,
                obtains: [],
            }),
            flee(
                'stock-up',
                { x: EAST_OF_STALL.x, z: EAST_OF_STALL.z, level: 0 },
                v => runesDue(v) && !atStall(v),
                { onFail: 'retry', maxFails: 3 },
                { tolerance: 1 },
            ),
            // A death here would take them, and with them the way to the first bolt.
            phase(
                bank,
                { area: MIND_BANK, deposit: [{ item: 'Mind rune' }] },
                {
                    name: 'bank-mind-runes',
                    when: v =>
                        chaos !== 0 &&
                        working(v) &&
                        v.floor === 0 &&
                        !done(v) &&
                        v.level('Magic') < BOLTS_FROM &&
                        v.inv('Mind rune') > 0,
                },
            ),
            ...(bankFrom < Infinity
                ? [
                      phase(
                          bank,
                          { area: MIND_BANK, deposit: [{ item: 'Coins' }] },
                          {
                              name: 'bank-coins',
                              when: v => working(v) && v.floor === 0 && v.coins >= bankFrom && !done(v),
                              onFail: 'retry',
                              maxFails: 3,
                          },
                      ),
                  ]
                : []),
            ...offEastDecks(() => true),
            ...sailWest(v => !working(v) && sailing(v)),
            phase(
                thieving,
                { npc: 'Man', area: LUMBRIDGE_MEN, food: TUTORIAL_FOOD },
                {
                    name: 'men',
                    when: v => inEast(v) && !canSail(v),
                    until: canSail,
                    onFail: 'retry',
                    maxFails: 5,
                },
            ),
            flee(
                'to-market',
                { x: 2660, z: 3300, level: 0 },
                // from the Guild, the loop's bank and its rocks too, for the runes' coins
                v => (working(v) || inYanilleLand(v) || byCamelot(v)) && !nearMarket(v),
                { onFail: 'retry', maxFails: 3 },
                { tolerance: 6 },
            ),
            ...stallFood(
                v => working(v) && nearMarket(v),
                v => (runesDue(v) ? hallFood(v) : TRIP_FOOD),
            ),
            ...knightsOnStallFood(knightsDone, v => working(v) && level(v) >= KNIGHTS_FROM && !runesDue(v)).filter(
                p => p.name === 'knights',
            ),
            phase(
                thieving,
                v => ({
                    npc: 'Guard',
                    area: { ...KNIGHT_AREA, radius: 26 },
                    food: [...STALL_FOOD, ...TUTORIAL_FOOD],
                    ...eatsBelow(v, 0.6),
                }),
                {
                    name: 'guards',
                    when: v => early(v) && level(v) >= GUARDS_FROM,
                    until: v => level(v) >= KNIGHTS_FROM || starving(v),
                    onFail: 'retry',
                    maxFails: 5,
                },
            ),
            phase(
                thieving,
                { npc: 'Man', area: ARDOUGNE_MEN, food: [...STALL_FOOD, ...TUTORIAL_FOOD] },
                {
                    name: 'ardougne-men',
                    when: early,
                    until: v => level(v) >= GUARDS_FROM || starving(v),
                    onFail: 'retry',
                    maxFails: 5,
                },
            ),
        ],
    });
};

/** Bolts from the Magic the tutorial's Mind runes give to 66 (plans/jail-magic.ts), and some over. */
export const JAIL_CHAOS = 165;

export default freshKnights(FIRST_STOP_COINS, 'fresh-knights', { chaos: JAIL_CHAOS });
