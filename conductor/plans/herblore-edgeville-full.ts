// Herblore -> 99 on chaos druid herbs from the Edgeville Dungeon (Wilderness level 1-4), brewing every potion a secondary
// can be stocked for: Super attack and Attack (Eye of newt, bought at Jatix), Restore (Red spiders' eggs, picked at the spawns
// beside the druids), Strength and Super strength (Limpwurt roots) and Prayer and Fishing potions (Snape grass), the last two
// banked beforehand by the herblore-supplies plan. A leaf whose secondary is not stocked stays banked clean. Only food goes
// into the Wilderness (a PvP death drops the pack).
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { WILDERNESS_MIN_FOOD } from '@conductor/lib/wilderness';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import fill from '@conductor/tasks/fill';
import herblore from '@conductor/tasks/herblore';
import pickup from '@conductor/tasks/pickup';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const druids = { x: 3113, z: 9936, radius: 23 };
const edgevilleBank = place('bank:edgeville-bank').area(3);
const FOOD = 'Swordfish';
// Food the fight starts with and leaves on: the Wilderness preflights (combat, travel) refuse fewer.
const MIN_FOOD = WILDERNESS_MIN_FOOD;
const CARRY_FOOD = 4;
/** Free slots with the food and the Coins kit held: anything less is loot to bank. */
const PACK_FREE = 28 - CARRY_FOOD - 1;
/** Banked potion leaves that start a potion leg (it runs on while a batch is left). */
const BREW_AT = 27;
/** Leaves per batch, with as many Vials of water and secondaries: 27 slots. */
const BATCH = 9;
/** Leaves a batch is worth withdrawing for. */
const MIN_BATCH = 3;
const BUY = 13;
const COINS = 400;
const EGGS = "Red spiders' eggs";
/** Eggs the pack takes up on a visit to the spawns, and the banked + held total below which a visit is made. */
const EGG_HOLD = 4;
const EGG_WANT = 9;
const eggSpawns = { x: 3122, z: 9951, radius: 8 };
const LOOT = ['Herb', 'Vial of water'];

/** The potions that share a secondary: their leaves, best potion first, and the secondary's item name. */
interface Group {
    key: string;
    leaves: string[];
    secondary: string;
    pairs: { unf: string; secondary: string }[];
}
const group = (key: string, secondary: string, leaves: [item: string, unf: string][]): Group => ({
    key,
    secondary,
    leaves: leaves.map(([item]) => item),
    pairs: leaves.map(([, unf]) => ({ unf, secondary })),
});
/** Super strength 3,125 XP, Fishing 2,812, Super attack 2,500, Prayer 2,187, Restore 1,562, Strength 1,250, Attack 625. */
const GROUPS: Group[] = [
    group('limpwurt', 'Limpwurt root', [
        ['Kwuarm', 'kwuarm'],
        ['Tarromin', 'tarromin'],
    ]),
    group('snape', 'Snape grass', [
        ['Avantoe', 'avantoe'],
        ['Ranarr weed', 'ranarr'],
    ]),
    group('newt', 'Eye of newt', [
        ['Irit leaf', 'irit'],
        ['Guam leaf', 'guam'],
    ]),
    group('eggs', EGGS, [['Harralander', 'harralander']]),
];
const pairs = GROUPS.flatMap(g => g.pairs);
const NEWT = GROUPS.find(g => g.key === 'newt')!;
const phaseNames = GROUPS.map(g => `batch-${g.key}`);
/** The phases of the potion leg: while the last run was one of these, the leg goes on below BREW_AT. */
const LEG = ['brew', 'stash', 'fill', 'buy', 'strip', ...phaseNames];

const food = (v: PlanView) => v.inv(FOOD);
const below = (v: PlanView) => v.z > 9000;
const herbs = (v: PlanView) => v.inv('Herb');
const packFull = (v: PlanView) => v.free <= 1;
const water = (v: PlanView) => v.inv('Vial of water');
const eggsBanked = (v: PlanView) => v.bank(EGGS) ?? 0;
const banked = (v: PlanView, items: string[]) => items.reduce((n, i) => n + (v.bank(i) ?? 0), 0);
/** The potions a group can make from the bank: the Eye of newt is bought, so only the leaves bound it. */
const potential = (v: PlanView, g: Group) =>
    g === NEWT ? banked(v, g.leaves) : Math.min(banked(v, g.leaves), v.bank(g.secondary) ?? 0);
const totalPotential = (v: PlanView) => GROUPS.reduce((n, g) => n + potential(v, g), 0);
/** The group a batch is withdrawn for: the one with the most potions to make, the best potion first on a tie. */
const richest = (v: PlanView): Group | undefined => {
    let best: Group | undefined;
    for (const g of GROUPS)
        if (potential(v, g) >= MIN_BATCH && potential(v, g) > (best ? potential(v, best) : 0)) best = g;
    return best;
};
const brewable = (v: PlanView) =>
    water(v) > 0 && GROUPS.some(g => v.inv(g.secondary) > 0 && g.leaves.some(l => v.inv(l) > 0));
const brewing = (v: PlanView) =>
    !below(v) &&
    herbs(v) === 0 &&
    (brewable(v) ||
        totalPotential(v) >= BREW_AT ||
        (totalPotential(v) >= BATCH && v.last !== null && LEG.includes(v.last.phase)));
/** Too few Vials of water (or Eye of newt for the leaves that need them) banked for the next batch. */
const needs = (v: PlanView) =>
    totalPotential(v) >= BATCH &&
    ((v.bank('Vial of water') ?? 99) < BATCH ||
        (potential(v, NEWT) >= MIN_BATCH && (v.bank('Eye of newt') ?? 99) < BATCH));

const batch = (g: Group) =>
    phase(
        bank,
        {
            area: edgevilleBank,
            depositAllExcept: ['Coins'],
            withdraw: [
                ...g.leaves.map((leaf, i) => ({
                    item: leaf,
                    count: BATCH,
                    upTo: true,
                    ...(i > 0 ? { fillTo: { items: g.leaves, count: BATCH } } : {}),
                })),
                { item: 'Vial of water', count: BATCH, upTo: true },
                { item: g.secondary, count: BATCH, upTo: true },
            ],
        },
        {
            name: `batch-${g.key}`,
            when: v => brewing(v) && !needs(v) && !brewable(v) && v.inv('Vial') === 0 && richest(v) === g,
        },
    );

export default definePlan({
    name: 'herblore-edgeville-full',
    description:
        'Herblore: chaos druid herbs in the Edgeville Dungeon (Wilderness level 1-4), cleaned and banked at Edgeville; every potion a stocked secondary allows (Attack, Super attack, Restore, Strength, Super strength, Prayer, Fishing)',
    until: v => v.level('Herblore') >= 99,
    bankNeeds: [{ item: FOOD, count: CARRY_FOOD }],
    kit: [{ item: 'Coins', count: COINS }],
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
        ...GROUPS.map(batch),
        phase(
            pickup,
            { area: eggSpawns, items: [{ item: EGGS, count: EGG_HOLD }], wilderness: true, maxWaitTicks: 60 },
            {
                name: 'eggs',
                when: v =>
                    below(v) &&
                    food(v) >= MIN_FOOD &&
                    eggsBanked(v) + v.inv(EGGS) < EGG_WANT &&
                    v.last?.phase === 'to-druids',
                onFail: 'continue',
            },
        ),
        // Back from the eggs (the deadly red spiders at the spawns are on the bot, so a walk would refuse): a fight whose small
        // area walks it to the druids and ends at once on arrival.
        phase(
            combat,
            {
                target: 'Chaos druid',
                skill: 'Strength',
                allowMaxed: true,
                food: [FOOD],
                eatBelow: 0.5,
                area: { x: 3110, z: 9934, radius: 6 },
                loot: LOOT,
                onFull: 'stop',
                wilderness: true,
                minFood: 1,
            },
            {
                name: 'from-eggs',
                when: v => below(v) && v.last?.phase === 'eggs',
                until: v => v.within({ x: 3110, z: 9934, radius: 10 }),
            },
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
            { name: 'to-bank', when: v => below(v) && (packFull(v) || food(v) < MIN_FOOD) },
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
                when: v =>
                    !below(v) &&
                    (v.free + Math.max(0, food(v) - CARRY_FOOD) < PACK_FREE ||
                        food(v) < CARRY_FOOD ||
                        v.runs('bank') === 0),
            },
        ),
        phase(
            travel,
            { to: { x: 3110, z: 9934 }, tolerance: 6, wilderness: true },
            { name: 'to-druids', when: v => !below(v) && food(v) >= MIN_FOOD },
        ),
    ],
});
