// Fresh Iron Man, part 9: Herblore 99 on the herbs Slayer dropped, then conductor5's body-rc route: law runes, a Body
// talisman, Plague City for the Ardougne Teleport, then the teleport loop to Runecraft 99 (plans/body-runecraft.ts), whose
// essence also ends Mining. Runecraft is last because it takes two thirds of the law runes, which the Magic Guild needs the
// Slayer block to restock.
import { dkReady } from '@conductor/plans/dk-prep';
import { inCell } from '@conductor/plans/dusty-key';
import { stealHp } from '@conductor/plans/goutweed-food';
import type { PlanView } from '@conductor/lib/plan';
import { TRIP_RUNES } from '@conductor/lib/runecraft-loop';
import { defineRoute } from '@conductor/lib/route';
import { ownedHp } from '@conductor/lib/food';
import {
    GOUTWEED_EATEN,
    herbloreDone,
    LAW_TRIPS,
    magicSmithingDone,
    naturesWanted,
    owned,
    runecraftDone as done,
    runecraftLaws,
    SPARE_CASTS,
    xpOf,
} from '@conductor/plans/lib/ironman';
import { outOfDungeon } from '@conductor/plans/lib/out-of-dungeon';
import { runesCost, runesMet } from '@conductor/plans/lib/guild-runes';
import { herbloreLaws, RC_VISIT } from '@conductor/plans/guild-runes-rc';
import { plagueKitHeld } from '@conductor/plans/plague-kit';
import { begun } from '@conductor/plans/lib/view';
import { north } from '@conductor/plans/goutweed';
import { midTrip } from '@conductor/plans/goutweed-potions';
import bank from '@conductor/tasks/bank';
import interact from '@conductor/tasks/interact';
import talk from '@conductor/tasks/talk';
import travel from '@conductor/tasks/travel';

const SCROLL = 'A magic scroll';
// Once the loop has begun (no earlier leg gives Runecraft XP) the runes are bought: a restart mid-loop holds fewer than the
// estimate from the first cast, and goes on while there is a trip's worth. The casts before the first XP are the spare.
const lawBought = (v: PlanView) =>
    Object.entries(RC_VISIT).every(([rune, count]) => owned(v, rune) >= count(v) - SPARE_CASTS) ||
    (xpOf(v, 'Runecraft') > 0 && TRIP_RUNES.every(r => owned(v, r.name) >= r.count));
const outOfDungeonForRunes = outOfDungeon(lawBought);
/** The Law talisman is held or banked, or the route buys every Law rune (LAW_TRIPS 0). */
const lawTalisman = (v: PlanView) => done(v) || LAW_TRIPS === 0 || owned(v, 'Law talisman') > 0;
/** Dunstan's smithy, Burthorpe. */
const DUNSTAN = { x: 2919, z: 3573 };
/** What the talisman's trip keeps: the rest is banked, as Dunstan gives nothing to a full pack. */
const TALISMAN_PACK = ['Coins', 'Law rune', 'Water rune', 'Air rune'];

/** On a goutweed trip: a restart there goes on with it. */
const atWork = (v: PlanView) => north(v) || midTrip(v);

/** What the walks after the Guild visit leave of the loop's runes: what counts as bought. */
const LEFT = {
    keep: [
        (v: PlanView) =>
            Object.fromEntries(
                Object.entries(RC_VISIT).map(([rune, count]) => [rune, Math.max(0, count(v) - SPARE_CASTS)]),
            ),
    ],
};

export default defineRoute({
    name: 'ironman-9-runecraft',
    spells: true,
    legs: [
        {
            // Part 7 stopped short of 99 for these herbs, which lie in the bank the block's restocks used.
            name: 'herblore-99',
            plan: 'goutweed-potions',
            spells: false, // it counts its casts itself
            prep: [
                ...outOfDungeon(atWork),
                {
                    // Slayer's teleports may have cast them all, and the plan ends the route short of 3
                    name: 'herblore-laws',
                    plan: 'guild-runes-rc',
                    until: v => atWork(v) || herbloreDone(v) || owned(v, 'Law rune') >= herbloreLaws(v),
                    maxTicks: 3_000,
                },
                {
                    // the plan asks for a trip's fish, which the block may have eaten
                    name: 'herblore-food',
                    plan: 'goutweed-food',
                    until: v => atWork(v) || ownedHp(v, GOUTWEED_EATEN) >= stealHp(v),
                    maxTicks: 20_000,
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
            // only when what the yews left is short of the runes
            prep: outOfDungeonForRunes,
            until: v => lawBought(v) || owned(v, 'Coins') >= runesCost(v, RC_VISIT),
            maxTicks: 20_000,
        },
        {
            name: 'rc-runes',
            plan: 'guild-runes-rc',
            prep: outOfDungeonForRunes,
            until: v => lawBought(v) || runesMet(v, RC_VISIT),
            // A short shelf of Law runes: the loop starts on what there is, as its Law altar trips make the rest. The
            // elementals have no such source and the store holds 3,000 of each, so the whole loop's are asked for.
            enough: v =>
                owned(v, 'Law rune') >= runecraftLaws(v) - SPARE_CASTS &&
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
            name: 'plague-kit',
            plan: 'plague-kit',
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
            until: v => v.questDone('elena'),
            maxTicks: 8_000, // measured 2,668 with two reruns
        },
        {
            name: 'read-scroll',
            spells: LEFT,
            task: interact,
            params: { target: 'item', name: `^${SCROLL}$`, option: 'Read' },
            until: v => v.questDone('elena') && v.inv(SCROLL) === 0,
            maxTicks: 200, // measured 13
        },
        {
            name: 'body-runecraft-99',
            plan: 'body-runecraft',
            spells: false, // the loop's own casts are its trips
            until: done,
            maxTicks: 90_000, // 176 ticks a trip measured, about 220 trips
        },
        // What a Guild shelf short of Nature runes left of part 6: met when it was not. The store has had the whole route to
        // restock.
        {
            name: 'guild-natures',
            plan: 'guild-natures',
            until: v => magicSmithingDone(v) || owned(v, 'Nature rune') >= naturesWanted(v),
            enough: v => owned(v, 'Nature rune') > 0,
            maxTicks: 3_000,
        },
        {
            name: 'magic-smithing-rest',
            plan: 'khazard-platebodies',
            spells: false,
            until: magicSmithingDone,
            maxTicks: 15_000,
        },
        {
            name: 'mining-99',
            plan: 'iron-varrock-99',
            until: v => v.level('Mining') >= 99,
            maxTicks: 30_000,
        },
    ],
});
