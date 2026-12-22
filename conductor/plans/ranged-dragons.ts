// Ranged 40 -> 99 on Taverley baby blue dragons: the best bow held (Magic, Willow or Oak shortbow) and the best arrows held (Steel, Iron), bones buried, food from Falador West.
// No prayers: with a Protect from Melee flick the fight was refused once the points ran out (no recharge in the loop), and
// without one Ranged 41 to 99 ran on the food alone.
// The arrows come from the bank (a `bank` restock takes what is there); with none anywhere, one Lowe's trip buys Iron arrows (and an Oak shortbow if no bow is held), and a bot still without arrows ends `no phase applies`.
// About 20% of the shots delete the arrow; the rest land in a pile that combat loots back (the bot's own arrow pile).
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { FOODS, fishPattern, packFish, takeFish } from '@conductor/lib/food';
import { inCombat } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const food: string[] = [...FOODS];
const foodN = (v: PlanView) => packFish(v);
/** Count in the pack plus worn, by exact name. */
const held = (v: PlanView, name: string): number => v.held(new RegExp(`^${name}$`, 'i'));
const below = (v: PlanView) => (v.state.player?.worldZ ?? 0) > 9000;
const nearGate = (v: PlanView) => (v.state.player?.worldX ?? 0) > 2908 && (v.state.player?.worldZ ?? 0) > 9780;

/** Best first. A bow is needed at its Ranged level; the ammo needs a bow of at least its tier (steel: oak, iron: any). */
const BOWS = [
    { name: 'Magic shortbow', level: 50 },
    { name: 'Willow shortbow', level: 20 },
    { name: 'Oak shortbow', level: 5 },
    { name: 'Shortbow', level: 1 },
] as const;
const AMMO = ['Steel arrow', 'Iron arrow'] as const;
const FOOD_MIN = 8;
const MIN_ARROWS = 50;
const arrowsHeld = (v: PlanView) => AMMO.reduce((n, a) => n + held(v, a), 0);
const ready = (v: PlanView) => below(v) && foodN(v) >= 3 && v.inv('Dusty key') > 0 && v.level('Ranged') < 99;
/** The strongest bow in the pack or worn that the level wields: the one a fight phase names. */
const bestBow = (v: PlanView) => BOWS.find(b => held(v, b.name) > 0 && v.level('Ranged') >= b.level)?.name;
/** A Magic shortbow alone is no bow before Ranged 50. */
const bowHeld = (v: PlanView) => bestBow(v) !== undefined;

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

const fights = BOWS.flatMap(bow =>
    AMMO.map(ammo =>
        phase(
            combat,
            { ...dragons, weapon: bow.name, ammo, loot: [ammo] },
            {
                name: `fight-${bow.name.split(' ')[0]!.toLowerCase()}-${ammo.split(' ')[0]!.toLowerCase()}`,
                when: v =>
                    ready(v) &&
                    bestBow(v) === bow.name &&
                    held(v, ammo) > 0 &&
                    (ammo === 'Iron arrow' ? held(v, 'Steel arrow') === 0 : true),
                until: v => v.level('Ranged') >= 99,
                onFail: 'retry',
                maxFails: 10,
            },
        ),
    ),
);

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
    needsUnless: v => held(v, 'Iron arrow') > 0 || held(v, 'Steel arrow') > 0,
    until: v => v.level('Ranged') >= 99,
    phases: [
        phase(
            bank,
            v => ({
                area: { x: 2947, z: 3367, radius: 6 },
                depositAllExcept: [
                    'Dusty key',
                    'Coins',
                    'Excalibur',
                    'Dragonfire shield',
                    'Magic shortbow',
                    'Willow shortbow',
                    'Oak shortbow',
                    'Shortbow',
                    'Steel arrow',
                    'Iron arrow',
                ],
                withdraw: [
                    // the Slayer block leaves it banked
                    { item: 'Dusty key', count: 1, upTo: true, fillTo: { items: ['Dusty key'], count: 1 } },
                    { item: 'Magic shortbow', count: 1, upTo: true },
                    { item: 'Willow shortbow', count: 1, upTo: true },
                    { item: 'Oak shortbow', count: 1, upTo: true },
                    { item: 'Shortbow', count: 1, upTo: true },
                    { item: 'Steel arrow', count: 1000, upTo: true },
                    { item: 'Iron arrow', count: 1000, upTo: true },
                    ...takeFish(v, 12),
                    { item: 'Coins', count: 11000, upTo: true },
                ],
            }),
            {
                name: 'restock',
                obtains: ['Coins'],
                // whichever bows and arrows the bank has; with none, Lowe's sells an Oak shortbow and Iron arrows
                optionalItems: ['Dusty key', 'Magic shortbow', 'Willow shortbow', 'Shortbow', 'Steel arrow'],
                when: v =>
                    !below(v) && (foodN(v) < FOOD_MIN || arrowsHeld(v) < MIN_ARROWS || !bowHeld(v)) && !fetchedLast(v),
            },
        ),
        // A bow and arrows only when the bank had none: the errand comes first so the fights name what it buys.
        phase(
            shop,
            {
                npc: 'Lowe',
                at: { x: 3232, z: 3423 },
                buy: [
                    { item: 'Oak shortbow', count: 1, maxUnitPrice: 150 },
                    { item: 'Iron arrow', count: 400, minCount: 100, maxUnitPrice: 40 },
                ],
            },
            {
                name: 'lowes',
                obtains: ['Oak shortbow', 'Iron arrow'],
                when: v => !below(v) && !bowHeld(v) && v.runs('restock') > 0 && v.runs('lowes') === 0,
            },
        ),
        phase(
            shop,
            // Lowe's stock runs short of a full quiver: whatever is left above minCount is worth the trip
            {
                npc: 'Lowe',
                at: { x: 3232, z: 3423 },
                buy: [{ item: 'Iron arrow', count: 800, minCount: 200, maxUnitPrice: 40 }],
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
                weapon: 'Excalibur',
                food,
                eatBelow: 0.5,
                area: { x: 2926, z: 9800, radius: 12 },
                maxLevelGap: 40,
            },
            {
                name: 'defend',
                optionalItems: ['Excalibur'],
                when: v => below(v) && inCombat(v) && nearGate(v),
                until: v => !inCombat(v),
                onFail: 'continue',
                maxFails: 8,
            },
        ),
        ...fights,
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
