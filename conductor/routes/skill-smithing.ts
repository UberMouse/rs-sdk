// Smithing 99 on a fresh Iron Man, with Magic 99 on the way when the Magic Guild's shelf reaches it. Coins at Ardougne, Magic 66
// through the bars of Port Sarim jail (the Guild's door), a first look at the Nature runes. Enough of them: the superheat loop
// between Port Khazard and Yanille to Magic 99, then the Knight's Sword and the rest of Smithing. Too few (`short-shelf`): the
// legs for Magic end by themselves, and Smithing goes on with the runes there are and Ardougne's furnace, which needs none.
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute, type Leg, type PrepLeg } from '@conductor/lib/route';
import { onTutorialIsland } from '@conductor/lib/route-bank';
import { ADAMANT_COINS } from '@conductor/plans/adamant-pickaxe';
import { hasGoodPick } from '@conductor/plans/buy-pickaxe';
import { FIRST_STOP_COINS, JAIL_CHAOS, LUMBRIDGE_MEN } from '@conductor/plans/fresh-knights';
import { hammerCoins } from '@conductor/plans/furnace-platebodies';
import { ownsStaff } from '@conductor/plans/guild-look';
import { REDBERRY_PIE, TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import { inArdougne, inEast } from '@conductor/plans/lib/sail';
import { begun } from '@conductor/plans/lib/view';
import { NATURE, natureCoins } from '@conductor/plans/lib/nature-shelf';
import { MORE_CHAOS } from '@conductor/plans/more-chaos';
import thieving from '@conductor/tasks/thieving';
import talk from '@conductor/tasks/talk';

// Each `until` also holds once a later leg has begun: a restart never goes back for coins that are spent.
/** More than the tutorial gives. */
const BOUGHT_AIR = 100;
/** The Magic Guild's. */
const doorOpens = (v: PlanView) => v.level('Magic') >= 66;
const casting = (v: PlanView) => v.level('Magic') > 1;
const magicDone = (v: PlanView) => v.level('Magic') >= 99;
const done = (v: PlanView) => v.level('Smithing') >= 99;
const sword = (v: PlanView) => begun(v, 'squire');
/**
 * The first stop is over: its coins and Chaos runes, and once under way, or with Betty's runes bought (a restart there or on
 * a ship), the Chaos runes alone, as fares and runes take from the coins.
 */
const opened = (v: PlanView) =>
    casting(v) ||
    (v.inv('Chaos rune') >= JAIL_CHAOS &&
        (v.coins >= FIRST_STOP_COINS || !inArdougne(v) || v.inv('Air rune') >= BOUGHT_AIR));
/** The coins for a full shelf's runes, the least the plan ends at, or the runes they bought: one with 5,000 is still short. */
const RUNES_BOUGHT = 300;
const coined = (v: PlanView) => v.coins >= natureCoins(v) || v.inv(NATURE) >= RUNES_BOUGHT;
const pied = (v: PlanView) => v.inv(REDBERRY_PIE) > 0;
/** The loop has begun: nothing else takes Smithing past the bronze's 17 before the sword. */
const looping = (v: PlanView) => v.level('Smithing') >= 25;

/** The legs for coins, runes and stolen food: their goals name no Thieving, which is how one sees they get on. */
const POCKETS = ['Thieving'];

/**
 * For a leg whose kit, fare or tool a death left no coins for: from the Men it wakes beside. Not `Leg.coins`, which the
 * legs before would keep back out of what they buy.
 */
const pocketMoney = (coins: number | ((v: PlanView) => number)): PrepLeg => ({
    name: 'pocket-money',
    task: thieving,
    params: { npc: 'Man', area: LUMBRIDGE_MEN, food: TUTORIAL_FOOD },
    until: v => v.coins + (v.bank('Coins') ?? 0) >= (typeof coins === 'number' ? coins : coins(v)),
    maxTicks: 2_500,
});
/** A pickaxe at Bob's, and the hammer. */
const TOOL_COINS = 15;
/** The kit of plans/sword-pie.ts; the ships to Yanille and back with the groceries are less. */
const ERRAND_COINS = 200;

const legs: Leg[] = [
    {
        name: 'skip-tutorial',
        task: talk,
        params: { npc: 'RuneScape Guide', choices: ['Yes'] },
        until: v => !onTutorialIsland(v.x, v.z),
        maxTicks: 200,
    },
    {
        name: 'first-coins',
        plan: 'fresh-knights',
        until: opened,
        alsoTrains: POCKETS,
        maxTicks: 9_000,
        // Its catches at 10 Hitpoints: a death takes the coins, and the Men at Lumbridge pay the ships again.
        restartsOnDeath: 3,
    },
    { name: 'magic-66', plan: 'jail-magic', until: doorOpens, deadEnds: ['no-casts'], maxTicks: 4_000 },
    {
        name: 'more-chaos',
        plan: 'more-chaos',
        until: v => doorOpens(v) || v.inv('Chaos rune') >= MORE_CHAOS,
        alsoTrains: POCKETS,
        maxTicks: 4_000,
    },
    { name: 'magic-66-2', plan: 'jail-magic', until: doorOpens, maxTicks: 4_000 },
    {
        name: 'smithing-15',
        plan: 'smithing-15',
        prep: [pocketMoney(TOOL_COINS)],
        until: v => v.level('Smithing') >= 15 && v.level('Mining') >= 31,
        maxTicks: 4_000,
    },
    {
        name: 'pickaxe',
        plan: 'adamant-pickaxe',
        coins: v => (hasGoodPick(v) ? 0 : ADAMANT_COINS),
        until: hasGoodPick,
        maxTicks: 3_000,
    },
    // Reads the shelf before any coins are earned for it.
    {
        name: 'guild-look',
        plan: 'guild-look',
        until: v => ownsStaff(v) || looping(v),
        deadEnds: ['no-staff'],
        maxTicks: 3_000,
    },
    {
        name: 'nature-coins',
        plan: 'market-coins',
        // the plan's own `until` ends it, at what the shelf's count makes the runes cost
        until: v => looping(v) || coined(v),
        deadEnds: ['short-shelf'],
        standIn: 'smithing-loop',
        alsoTrains: POCKETS,
        maxTicks: 9_000,
    },
    {
        name: 'magic-99',
        plan: 'khazard-fresh',
        // begun in the short branch, the sword is behind the loop: what runes are left are the last legs'
        until: v => magicDone(v) || done(v) || sword(v),
        deadEnds: ['short-shelf', 'no-natures', 'no-staff'],
        standIn: 'smithing-loop',
        maxTicks: 25_000,
    },
    // The runes ran out under 99, bought away or dearer than reckoned: the coins for the rest, and on. A short shelf ends both.
    {
        name: 'nature-coins-2',
        plan: 'market-coins',
        until: v => magicDone(v) || sword(v) || coined(v),
        deadEnds: ['short-shelf'],
        standIn: 'smithing-loop',
        alsoTrains: POCKETS,
        maxTicks: 9_000,
    },
    {
        name: 'magic-99-2',
        plan: 'khazard-fresh',
        until: v => magicDone(v) || done(v) || sword(v),
        deadEnds: ['short-shelf', 'no-natures', 'no-staff'],
        standIn: 'smithing-loop',
        maxTicks: 25_000,
    },
    {
        name: 'back-east',
        plan: 'back-east',
        // not on the ship's deck in Port Sarim
        until: v => sword(v) || (inEast(v) && v.floor === 0),
        alsoTrains: POCKETS,
        maxTicks: 2_500,
    },
    {
        name: 'sword-prep',
        plan: 'sword-pie',
        deadEnds: ['no-shell'],
        prep: [pocketMoney(ERRAND_COINS)],
        until: v => sword(v) || (pied(v) && v.inv('Iron bar') >= 2),
        alsoTrains: ['Cooking', 'Mining'],
        maxTicks: 5_000,
    },
    // Every shell burnt.
    {
        name: 'more-shells',
        plan: 'shell-trip',
        prep: [pocketMoney(ERRAND_COINS)],
        until: v => sword(v) || pied(v) || v.inv('Pie shell') + v.inv('Uncooked berry pie') > 0,
        alsoTrains: POCKETS,
        maxTicks: 4_000,
    },
    {
        name: 'sword-prep-2',
        plan: 'sword-pie',
        prep: [pocketMoney(ERRAND_COINS)],
        until: v => sword(v) || (pied(v) && v.inv('Iron bar') >= 2),
        alsoTrains: ['Cooking', 'Mining'],
        maxTicks: 5_000,
    },
    {
        name: 'knights-sword',
        plan: 'knights-sword-stall',
        until: v => v.questDone('squire'),
        maxTicks: 4_500,
    },
    {
        name: 'smithing-loop',
        plan: 'khazard-smithing',
        until: done,
        deadEnds: ['no-natures', 'no-staff'],
        standIn: 'smithing-99',
        alsoTrains: ['Magic', 'Mining'],
        maxTicks: 25_000,
    },
    {
        name: 'smithing-99',
        plan: 'furnace-platebodies',
        prep: [pocketMoney(hammerCoins)],
        until: done,
        alsoTrains: ['Mining'],
        maxTicks: 30_000,
    },
];

// The clock is time logged in, and nobody sits a sold-out shelf out logged out: every leg goes on with what there is.
export default defineRoute({ name: 'skill-smithing', legs: legs.map(leg => ({ ...leg, waits: 0 })) });
