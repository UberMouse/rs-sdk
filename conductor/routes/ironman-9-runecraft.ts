// Fresh Iron Man, part 9: Herblore 99 on the herbs Slayer dropped, then conductor5's body-rc route: law runes, a Body
// talisman, then the teleport loop (its Ardougne Teleport is part 4's Plague City) to Runecraft 99 (plans/body-runecraft.ts), whose
// essence also ends Mining. Runecraft is last because it takes two thirds of the law runes, which the Magic Guild needs the
// Slayer block to restock.
import { hammerCoins } from '@conductor/plans/furnace-platebodies';
import { shopping } from '@conductor/plans/khazard-platebodies';
import { dkReady } from '@conductor/plans/dk-prep';
import { inCell } from '@conductor/plans/dusty-key';
import { stealHp } from '@conductor/plans/goutweed-food';
import type { PlanView } from '@conductor/lib/plan';
import { tripUnderWay } from '@conductor/plans/body-runecraft';
import { defineRoute } from '@conductor/lib/route';
import { ownedHp } from '@conductor/lib/food';
import { MAX_XP } from '@conductor/lib/xp';
import {
    GOUTWEED_EATEN,
    herbloreDone,
    LAW_TRIPS,
    magicSmithingDone,
    naturesRest,
    owned,
    runecraftDone as done,
    runecraftLaws,
    runecraftRunes,
    SPARE_CASTS,
    xpOf,
} from '@conductor/plans/lib/ironman';
import { castsOut, outOfDungeon } from '@conductor/plans/lib/out-of-dungeon';
import { runesCostEmpty, runesMet } from '@conductor/plans/lib/guild-runes';
import { herbloreLaws, herbloreLawsLow, RC_VISIT } from '@conductor/plans/guild-runes-rc';
import { rcCoins } from '@conductor/plans/knight-coins-rc';
import { north } from '@conductor/plans/lib/goutweed-places';
import { shoppingCoins } from '@conductor/plans/lib/goutweed-brewing';
import { midTrip } from '@conductor/plans/lib/goutweed-trips';
import bank from '@conductor/tasks/bank';
import talk from '@conductor/tasks/talk';
import travel from '@conductor/tasks/travel';

/** Law runes a law trip is worth: 23 brought, and 4 its XP saves the body trips. */
const LAWS_A_TRIP = 27;
/** The loop has what its trips still cast, and the law trips left what they cast: a restart mid-loop holds no more than that. */
const loopServed = (v: PlanView) => {
    const each = runecraftRunes(v);
    const lawTrips = LAW_TRIPS && Math.ceil(Math.max(0, each - owned(v, 'Law rune')) / LAWS_A_TRIP);
    const needs = { 'Water rune': each, 'Air rune': each + 3 * lawTrips };
    return (
        Object.entries(needs).every(([rune, n]) => owned(v, rune) >= n - SPARE_CASTS) &&
        // `each` has the spare casts in it, a law trip's Fire rune has none
        owned(v, 'Fire rune') >= lawTrips &&
        (LAW_TRIPS > 0 || owned(v, 'Law rune') >= each - SPARE_CASTS)
    );
};
// Runecraft XP alone does not say that the loop has begun: own-laws gives some and spends its runes.
const lawBought = (v: PlanView) =>
    tripUnderWay(v) ||
    Object.entries(RC_VISIT).every(([rune, count]) => owned(v, rune) >= count(v) - SPARE_CASTS) ||
    (xpOf(v, 'Runecraft') > 0 && loopServed(v));
const outOfDungeonForRunes = outOfDungeon(lawBought);
/** The Law talisman is held or banked, or the route buys every Law rune (LAW_TRIPS 0). */
const lawTalisman = (v: PlanView) => done(v) || LAW_TRIPS === 0 || owned(v, 'Law talisman') > 0;
/** Dunstan's smithy, Burthorpe. */
const DUNSTAN = { x: 2919, z: 3573 };
/** What the talisman's trip keeps: the rest is banked, as Dunstan gives nothing to a full pack. */
const TALISMAN_PACK = ['Coins', 'Law rune', 'Water rune', 'Air rune'];

/** On a goutweed trip: a restart there goes on with it. */
const atWork = (v: PlanView) => north(v) || midTrip(v);
/** Herblore's coins, asked before the way out of the last Slayer task's dungeon: its cast is counted. */
function herbloreCoins(v: PlanView): number {
    if (!late(v) || atWork(v)) return 0;
    const cast = castsOut(v) ? 1 : 0;
    const laws = herbloreLawsLow(v, cast) ? runesCostEmpty(v, { 'Law rune': w => herbloreLaws(w) + cast }) : 0;
    return laws + shoppingCoins(v);
}

/** Vials, newts and chocolate for the rest of Herblore: 3,766 coins for 328,830 XP, and 245 to 891 for the last 310,000 (2026-12-23 and 24). */
const COINS_AN_XP = 0.012;

/** What the walks after the Guild visit leave of the loop's runes: what counts as bought. */
const LEFT = {
    keep: [
        (v: PlanView) =>
            Object.fromEntries(
                Object.entries(RC_VISIT).map(([rune, count]) => [rune, Math.max(0, count(v) - SPARE_CASTS)]),
            ),
    ],
};

/** Nature runes one logged-out wait of 15 minutes brings back: one in 300 ticks. */
const NATURES_A_WAIT = 7;
/** A Nature rune's price at an emptied shelf: with fewer coins the visit may buy nothing, and with none its plan has no phase. */
const NATURE_PRICE = 120;
/** After the Slayer block: the last legs state their coins from here on. */
const late = (v: PlanView) => v.level('Slayer') >= 99;
const naturesShort = (v: PlanView) => naturesRest(v) - owned(v, 'Nature rune');

export default defineRoute({
    name: 'ironman-9-runecraft',
    spells: true,
    legs: [
        {
            // Part 7 stopped short of 99 for these herbs, which lie in the bank the block's restocks used.
            name: 'herblore-99',
            plan: 'goutweed-potions',
            // asked once Slayer is over, whose casts leave more or less of the Laws
            coins: herbloreCoins,
            spends: v => Math.ceil((MAX_XP - xpOf(v, 'Herblore')) * COINS_AN_XP),
            spells: false, // it counts its casts itself
            wants: ['no-laws'], // played again once the Guild has some
            prep: [
                ...outOfDungeon(atWork),
                {
                    // Slayer's teleports may have cast them all, and the plan ends the route short of 3
                    name: 'herblore-laws',
                    plan: 'guild-laws-herblore',
                    until: v => atWork(v) || !herbloreLawsLow(v),
                    maxTicks: 3_000,
                },
                // the way to the herbs: a death in Slayer's last tasks takes it, and part 7's leg for it is past
                {
                    name: 'herblore-key-kit',
                    plan: 'dk-prep',
                    until: v => atWork(v) || owned(v, 'Dusty key') > 0 || dkReady(v),
                    maxTicks: 1_000,
                },
                {
                    name: 'herblore-key',
                    plan: 'dusty-key',
                    until: v => atWork(v) || (owned(v, 'Dusty key') > 0 && !inCell(v)),
                    maxTicks: 3_500,
                },
                {
                    // the plan asks for a trip's fish, which the block may have eaten
                    name: 'herblore-food',
                    plan: 'goutweed-food',
                    until: v => atWork(v) || ownedHp(v, GOUTWEED_EATEN) >= stealHp(v),
                    maxTicks: 20_000,
                },
            ],
            until: herbloreDone,
            maxTicks: 120_000,
        },
        // Troll Stronghold's reward, which the Law altar trips need: without it the Laws run out after ten trips. Skipped
        // while it is held or banked. Dunstan gives another only to an account that has none, bank included.
        {
            name: 'law-talisman',
            prep: [
                ...outOfDungeon(lawTalisman),
                {
                    name: 'talisman-pack',
                    task: bank,
                    params: { depositAllExcept: TALISMAN_PACK },
                    until: v => lawTalisman(v) || v.state.inventory.every(i => TALISMAN_PACK.includes(i.name)),
                    maxTicks: 2_000,
                },
                {
                    name: 'to-dunstan',
                    task: travel,
                    params: { to: { ...DUNSTAN, level: 0 }, tolerance: 4, flee: true },
                    until: v => lawTalisman(v) || v.within({ ...DUNSTAN, radius: 8 }),
                    maxTicks: 2_000,
                },
            ],
            task: talk,
            params: { npc: '^Dunstan$', choices: ['another law talisman'] },
            until: lawTalisman,
            maxTicks: 100,
        },
        {
            name: 'rc-coins',
            plan: 'knight-coins-rc',
            refills: true,
            // only when what the yews left is short of the runes at an emptied shelf
            prep: outOfDungeonForRunes,
            until: v => lawBought(v) || owned(v, 'Coins') >= rcCoins(v),
            maxTicks: 20_000,
        },
        {
            name: 'rc-runes',
            plan: 'guild-runes-rc',
            spends: v => runesCostEmpty(v, RC_VISIT),
            prep: outOfDungeonForRunes,
            until: v => lawBought(v) || runesMet(v, RC_VISIT),
            // A short shelf of Law runes is waited for, and then the loop starts on what there is, or on foot, as its Law altar
            // trips make the rest. The elementals have no such source and the store holds 3,000 of each: all are asked for.
            waitFor: v => owned(v, 'Law rune') >= runecraftLaws(v) - SPARE_CASTS,
            enough: v =>
                (owned(v, 'Law rune') >= runecraftLaws(v) - SPARE_CASTS || owned(v, 'Law talisman') > 0) &&
                // one a Law altar trip: without them the loop runs out of Law runes
                owned(v, 'Fire rune') >= LAW_TRIPS &&
                Object.entries(RC_VISIT).every(
                    ([rune, count]) => rune === 'Law rune' || owned(v, rune) >= count(v) - SPARE_CASTS,
                ),
            maxTicks: 3_000,
        },
        {
            name: 'body-talisman',
            plan: 'body-talisman',
            spells: LEFT,
            until: v => done(v) || owned(v, 'Body talisman') > 0,
            maxTicks: 6_000, // mean 1,160 (3 in 128 a Guard, 27.2 ticks a kill); 3,159 was the longest hunt recorded
        },
        {
            name: 'body-runecraft-99',
            plan: 'body-runecraft',
            // its essence is what ends Mining: iron mined in its place would be ticks thrown away
            trains: ['Runecraft', 'Mining'],
            spells: false, // the loop's own casts are its trips
            until: done,
            maxTicks: 90_000, // 176 ticks a trip measured, about 220 trips
        },
        // What a Guild shelf short of Nature runes left of part 6: met when it was not. One visit buys what has come back since,
        // those are cast, and the furnace makes the bars still missing: nothing here waits for the shelf or ends at it.
        {
            name: 'guild-natures',
            plan: 'guild-natures',
            // no coins are stolen for it: a bare shelf left part 6's unspent, and may be bare still
            spends: 72_000,
            // only here at the end, or a process that starts the route with no coins would pass over it
            until: v => magicSmithingDone(v) || naturesShort(v) <= 0 || (late(v) && owned(v, 'Coins') < NATURE_PRICE),
            enough: () => true,
            // A wait logged out is 2,250 ticks on the clock and some 50 in the world; the furnace takes about 500 for its first
            // few bars and 28 for each after, in the world. So waited for only when one wait brings all that is missing.
            waitFor: v => naturesShort(v) <= 0 || naturesShort(v) > NATURES_A_WAIT,
            waits: 1,
            // Magic has no furnace: short of it the shelf is asked again
            once: { errand: 'last-natures', made: v => v.level('Magic') >= 99 },
            maxTicks: 3_000,
        },
        {
            name: 'magic-smithing-rest',
            plan: 'khazard-platebodies',
            // its plan refuses to start without: the furnace after it would wait for ever
            coins: v => (late(v) && !magicSmithingDone(v) && owned(v, 'Nature rune') > 0 ? shopping(v) : 0),
            spends: 2_010, // a staff and a Hammer, when gone
            spells: false,
            until: magicSmithingDone,
            deadEnds: ['no-natures', 'no-staff'],
            standIn: 'smithing-furnace',
            maxTicks: 15_000,
        },
        {
            name: 'magic-casts',
            plan: 'magic-casts',
            doesWithout: ['Staff of air'], // Air runes serve
            spells: false,
            // Magic only: the bars still missing are the furnace's
            until: v => v.level('Magic') >= 99,
            // the furnace after it does not wait for these runes: nothing later brings any
            deadEnds: ['no-runes'],
            maxTicks: 6_000,
        },
        {
            name: 'smithing-furnace',
            plan: 'furnace-platebodies',
            coins: v => (late(v) && v.level('Smithing') < 99 ? hammerCoins(v) : 0),
            // Magic is 99 by the casts before: were it not, this must not pass for the end of the route
            until: magicSmithingDone,
            maxTicks: 45_000, // 28 a bar, and 911 bars with no Nature rune bought all route
        },
        {
            name: 'mining-99',
            plan: 'iron-varrock-99',
            until: v => v.level('Mining') >= 99,
            maxTicks: 30_000,
        },
    ],
});
