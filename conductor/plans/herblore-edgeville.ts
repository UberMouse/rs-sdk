// Herblore 57 -> 99 on chaos druid herbs, the Edgeville Dungeon variant of herblore-loop: kill the 11 druids at Wilderness
// level 1-4 (underground, z >= 9920), take their Herb drops and Vials of water, clean on the way to the Edgeville bank and bank
// everything; the potion leg of herblore-loop (Eye of newt and Vials from Jatix, filled at the Taverley fountain) turns
// banked Guam and Irit into Attack and Super attack potions. Only food goes into the
// Wilderness (a PvP death drops the pack). Measured ~81k Herblore/h, level 57 start (wiki/skills/herblore.md).
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import fill from '@conductor/tasks/fill';
import herblore, { cleaning } from '@conductor/tasks/herblore';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';
import { WILDERNESS_MIN_FOOD } from '@conductor/lib/wilderness';

const druids = { x: 3113, z: 9936, radius: 23 };
const edgevilleBank = place('bank:edgeville-bank').area(3);
const FOOD = 'Swordfish';
// Food the fight starts with and leaves on: the Wilderness preflights (combat, travel) refuse fewer.
const MIN_FOOD = WILDERNESS_MIN_FOOD;
const CARRY_FOOD = 4;
const PACK_FREE = 28 - CARRY_FOOD;
const BREW_AT = 27;
const BATCH = 9;
const BUY = 13;
const COINS = 400;
const pairs = [
    { unf: 'irit', secondary: 'Eye of newt' },
    { unf: 'guam', secondary: 'Eye of newt' },
];
const LEG = ['brew', 'stash', 'fill', 'buy', 'strip', 'batch'];
const LOOT = ['Herb', 'Vial of water'];

const food = (v: PlanView) => v.inv(FOOD);
const below = (v: PlanView) => v.z > 9000;
const herbs = (v: PlanView) => v.inv('Herb');
const packFull = (v: PlanView) => v.free <= 1;
const potionHerbs = (v: PlanView) => (v.bank('Guam leaf') ?? 0) + (v.bank('Irit leaf') ?? 0);
const water = (v: PlanView) => v.inv('Vial of water');
const newts = (v: PlanView) => v.inv('Eye of newt');
const leaves = (v: PlanView) => v.inv('Guam leaf') + v.inv('Irit leaf');
const brewable = (v: PlanView) => leaves(v) > 0 && water(v) > 0 && newts(v) > 0;
const brewing = (v: PlanView) =>
    !below(v) &&
    herbs(v) === 0 &&
    (brewable(v) ||
        potionHerbs(v) >= BREW_AT ||
        (potionHerbs(v) >= BATCH && v.last !== null && LEG.includes(v.last.phase)));
const needs = (v: PlanView) =>
    potionHerbs(v) >= BATCH && ((v.bank('Vial of water') ?? 99) < BATCH || (v.bank('Eye of newt') ?? 99) < BATCH);

export default definePlan({
    name: 'herblore-edgeville',
    description:
        'Herblore: chaos druid herbs in the Edgeville Dungeon (Wilderness level 1-4), cleaned and banked at Edgeville; Attack and Super attack potions from the leaves',
    until: v => v.level('Herblore') >= 99,
    bankNeeds: [
        { item: FOOD, count: CARRY_FOOD },
        { item: 'Coins', count: COINS },
    ],
    // Combat 60+ is for the way and the dungeon (Wilderness skeletons, spiders and giants on the trip, the dungeon's own
    // hazards), not for the level-13 chaos druids.
    requires: { 'combat level 60+': v => (v.state.player?.combatLevel ?? 0) >= 60 },
    phases: [
        phase(
            herblore,
            { mode: 'all', pairs },
            { name: 'brew', when: v => brewing(v) && brewable(v), onFail: 'continue' },
        ),
        phase(
            herblore,
            { mode: 'clean' },
            { name: 'clean', when: v => !below(v) && herbs(v) > 0 && v.last?.phase !== 'clean', onFail: 'continue' },
        ),
        phase(
            bank,
            { area: edgevilleBank, depositAllExcept: ['Coins'] },
            {
                name: 'stash',
                when: v => brewing(v) && v.runs('buy') > v.runs('stash') && water(v) > 0 && v.inv('Vial') === 0,
            },
        ),
        phase(
            fill,
            { container: 'Vial', area: { x: 2891, z: 3438, radius: 3 } },
            { name: 'fill', when: v => brewing(v) && v.inv('Vial') > 0 },
        ),
        phase(
            shop,
            {
                npc: 'Jatix',
                at: { x: 2899, z: 3427 },
                buy: [
                    { item: 'Vial', count: BUY, maxUnitPrice: 3 },
                    { item: 'Eye of newt', count: BUY, maxUnitPrice: 5 },
                ],
            },
            {
                name: 'buy',
                when: v => brewing(v) && needs(v) && v.free >= 2 * BUY && v.runs('buy') === v.runs('stash'),
            },
        ),
        phase(
            bank,
            {
                area: edgevilleBank,
                depositAllExcept: ['Coins'],
                withdraw: [{ item: 'Coins', count: COINS, upTo: true, fillTo: { items: ['Coins'], count: COINS } }],
            },
            {
                name: 'strip',
                when: v => brewing(v) && needs(v) && v.free < 2 * BUY && v.runs('buy') === v.runs('stash'),
            },
        ),
        phase(
            bank,
            {
                area: edgevilleBank,
                depositAllExcept: ['Coins'],
                withdraw: [
                    { item: 'Irit leaf', count: BATCH, upTo: true },
                    {
                        item: 'Guam leaf',
                        count: BATCH,
                        upTo: true,
                        fillTo: { items: ['Irit leaf', 'Guam leaf'], count: BATCH },
                    },
                    { item: 'Vial of water', count: BATCH, upTo: true },
                    { item: 'Eye of newt', count: BATCH, upTo: true },
                ],
            },
            { name: 'batch', when: v => brewing(v) && !needs(v) && !brewable(v) && v.inv('Vial') === 0 },
        ),
        phase(
            combat,
            {
                target: 'Chaos druid',
                skill: 'Strength',
                allowMaxed: true,
                food: [FOOD],
                eatBelow: 0.5,
                area: druids,
                loot: LOOT,
                onFull: 'stop',
                wilderness: true,
                minFood: MIN_FOOD,
            },
            // Leaves with food still held: the to-bank trip's preflight needs at least 1 (minFood 1).
            {
                name: 'fight',
                when: v => below(v) && food(v) >= MIN_FOOD && !packFull(v),
                until: v => food(v) < MIN_FOOD,
            },
        ),
        phase(
            travel,
            { to: { x: edgevilleBank.x, z: edgevilleBank.z }, tolerance: 4, wilderness: true, flee: true, minFood: 1 },
            { name: 'to-bank', carry: cleaning(), when: v => below(v) && (packFull(v) || food(v) < MIN_FOOD) },
        ),
        phase(
            bank,
            {
                area: edgevilleBank,
                depositAllExcept: [FOOD],
                withdraw: [{ item: FOOD, count: CARRY_FOOD, upTo: true, fillTo: { items: [FOOD], count: CARRY_FOOD } }],
            },
            {
                name: 'bank',
                when: v => !below(v) && (v.free < PACK_FREE || food(v) < CARRY_FOOD || v.runs('bank') === 0),
            },
        ),
        phase(
            travel,
            { to: { x: 3110, z: 9934 }, tolerance: 6, wilderness: true },
            { name: 'to-druids', when: v => !below(v) && food(v) >= MIN_FOOD },
        ),
    ],
});
