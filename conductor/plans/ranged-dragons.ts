// Ranged 40 -> 99 on Taverley baby blue dragons: the best bow and the best arrows it shoots, bones buried, food from Falador West.
// No prayers: with a Protect from Melee flick the fight was refused once the points ran out (no recharge in the loop), and
// without one Ranged 41 to 99 ran on the food alone.
// The arrows come from the bank (a `bank` restock takes what is there); with none anywhere, one Lowe's trip buys Iron arrows (and an Oak shortbow if no bow is held), and a bot still without arrows ends `no phase applies`.
// About 20% of the shots delete the arrow; the rest land in a pile that combat loots back (the bot's own arrow pile).
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { FOODS, fishPattern, packFish, takeFish } from '@conductor/lib/food';
import { exact, arrowsFor, BOW, toKeep, toTake } from '@conductor/lib/intents';
import { inCombat } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';
import { EXCALIBUR, IRON_ARROW } from '@conductor/plans/lib/named';

const food: string[] = [...FOODS];
const foodN = (v: PlanView) => packFish(v);
const below = (v: PlanView) => (v.state.player?.worldZ ?? 0) > 9000;
const nearGate = (v: PlanView) => (v.state.player?.worldX ?? 0) > 2908 && (v.state.player?.worldZ ?? 0) > 9780;

const OAK = exact('Oak shortbow', 'the best bow Lowe sells for so little');
const FOOD_MIN = 8;
const MIN_ARROWS = 50;
/** Fights that fail in a row: one for each kind of arrow that runs out on a trip (the six metals), and four for trouble. */
const MAX_FAILS = 10;
/** What the bow held shoots: a better one may be banked. */
const arrows = (v: PlanView) => arrowsFor({ ...v, bank: () => 0 });
const arrowsHeld = (v: PlanView) => v.held(arrows(v));
const ready = (v: PlanView) => below(v) && foodN(v) >= 3 && v.inv('Dusty key') > 0 && v.level('Ranged') < 99;
const bowHeld = (v: PlanView) => v.held(BOW) > 0;

/**
 * The last finished phase was a bank or Lowe's errand: the stock is what those could fetch, so another restock right
 * after would find the same. A fight, the walk up or any later phase in between makes a restock worth trying again.
 */
const fetchedLast = (v: PlanView) => ['restock', 'lowes', 'lowes-arrows'].includes(v.last?.phase ?? '');

const dragons = {
    target: 'Baby blue dragon',
    skill: 'Ranged' as const,
    food,
    eatBelow: 0.5,
    buryBones: true,
    area: { x: 2898, z: 9766, radius: 13 },
    respawnWaitTicks: 60,
    maxLevelGap: 60,
};

export default definePlan({
    name: 'ranged-dragons',
    method: 'baby-blue-dragons-taverley-ranged',
    description:
        'Ranged (best bow and arrows held, rapid style) and Prayer (bones buried) on Taverley baby blue dragons',
    requires: { 'Dusty key': v => v.inv('Dusty key') > 0 || !below(v) },
    // The Excalibur (no shop sells it) is optional: the defend phase continues without it, so it is no bankNeed.
    // With no arrows anywhere, Lowe's sells a bow (100 gp) and 1,200 Iron arrows (3,600 gp): 3,700 gp. A run holding arrows buys nothing.
    // The fights need food, which only the restock bank run gets.
    bankNeeds: [
        { item: 'Coins', count: 3700 },
        { item: fishPattern(), label: 'fish', count: FOOD_MIN },
    ],
    needsUnless: v => arrowsHeld(v) >= MIN_ARROWS,
    until: v => v.level('Ranged') >= 99,
    phases: [
        phase(
            bank,
            v => ({
                area: { x: 2947, z: 3367, radius: 6 },
                depositAllExcept: ['Dusty key', 'Coins', EXCALIBUR, 'Dragonfire shield', BOW, arrowsFor(v)],
                withdraw: [
                    // the Slayer block leaves it banked
                    { item: 'Dusty key', count: 1, upTo: true, fillTo: { items: ['Dusty key'], count: 1 } },
                    BOW,
                    { fill: arrowsFor(v), count: 1000 },
                    ...takeFish(v, 12),
                    { item: 'Coins', count: 11000, upTo: true },
                ],
            }),
            {
                name: 'restock',
                obtains: ['Coins'],
                // whichever bows and arrows the bank has; with none, Lowe's sells an Oak shortbow and Iron arrows
                optionalItems: ['Dusty key'],
                when: v =>
                    !below(v) &&
                    (foodN(v) < FOOD_MIN ||
                        arrowsHeld(v) < MIN_ARROWS ||
                        !bowHeld(v) ||
                        toTake(BOW, v) !== undefined) &&
                    !fetchedLast(v),
            },
        ),
        // A bow and arrows only when the bank had none: the errand comes first so the fights name what it buys.
        phase(
            shop,
            {
                npc: 'Lowe',
                at: { x: 3232, z: 3423 },
                buy: [
                    { item: OAK, count: 1, maxUnitPrice: 150 },
                    { item: IRON_ARROW, count: 400, minCount: 100, maxUnitPrice: 40 },
                ],
                // the hundred arrows from an empty shelf
                patience: 1_050,
            },
            {
                name: 'lowes',
                obtains: [OAK, IRON_ARROW],
                when: v => !below(v) && !bowHeld(v) && v.runs('restock') > 0 && v.runs('lowes') === 0,
            },
        ),
        phase(
            shop,
            // Lowe's stock runs short of a full quiver: whatever is left above minCount is worth the trip
            {
                npc: 'Lowe',
                at: { x: 3232, z: 3423 },
                buy: [{ item: IRON_ARROW, count: 800, minCount: 60, maxUnitPrice: 40 }],
                patience: 1_050,
            },
            {
                name: 'lowes-arrows',
                when: v =>
                    !below(v) && bowHeld(v) && arrowsHeld(v) < MIN_ARROWS && v.runs('restock') > 0 && v.free >= 3,
            },
        ),
        phase(
            combat,
            {
                target: 'Lesser demon',
                skill: 'Strength',
                allowMaxed: true,
                weapon: EXCALIBUR,
                food,
                eatBelow: 0.5,
                area: { x: 2926, z: 9800, radius: 12 },
                maxLevelGap: 40,
            },
            {
                name: 'defend',
                optionalItems: [EXCALIBUR],
                when: v => below(v) && inCombat(v) && nearGate(v),
                until: v => !inCombat(v),
                onFail: 'continue',
                maxFails: 8,
            },
        ),
        // one kind of arrow a fight, the best held: it ends when that is gone, and the next fight shoots the next
        phase(
            combat,
            v => {
                const ammo = toKeep(arrows(v), v);
                return { ...dragons, weapon: toKeep(BOW, v), ammo, loot: ammo ? [ammo] : [] };
            },
            {
                name: 'fight',
                when: v => ready(v) && bowHeld(v) && arrowsHeld(v) > 0,
                // the food eaten ends it `done`, which clears the count: what may fail in a row is one trip's
                until: v => v.level('Ranged') >= 99 || foodN(v) === 0,
                onFail: 'retry',
                maxFails: MAX_FAILS,
            },
        ),
        phase(
            travel,
            { to: { x: 2947, z: 3370 }, tolerance: 3, flee: true },
            {
                name: 'leave',
                when: v => below(v) && (foodN(v) < 3 || arrowsHeld(v) === 0),
                maxFails: 4,
                // "still in combat after fleeing there" clears on a second go
                onFail: 'retry',
            },
        ),
        phase(
            travel,
            { to: { x: 2898, z: 9768 }, tolerance: 5 },
            {
                name: 'to-dragons',
                when: v => !below(v) && foodN(v) >= FOOD_MIN && bowHeld(v) && arrowsHeld(v) >= MIN_ARROWS,
            },
        ),
    ],
});
