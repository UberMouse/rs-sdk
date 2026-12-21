// Herblore -> 99 on chaos druid herbs from the Edgeville Dungeon (Wilderness level 1-4), brewing every potion a secondary
// can be stocked for: Super attack and Attack (Eye of newt, bought at Jatix), Restore (Red spiders' eggs, picked at the spawns
// beside the druids), Strength and Super strength (Limpwurt roots) and Prayer and Fishing potions (Snape grass), the last two
// banked beforehand by the herblore-supplies plan. A leaf whose secondary is not stocked, or whose potion the Herblore level
// does not yet allow, stays banked clean. Only food goes into the Wilderness in the pack (a PvP death drops it); what is worn
// goes in too, so the plan refuses to start unless every worn item is cheap (bronze to mithril, leather, a coif). The eggs
// are taken only from their spawn tiles and while no other player is in view (an Iron Man account is disqualified by taking
// another player's drop); a failed egg run flees to the bank. This plan supersedes herblore-edgeville (the same trip with
// only the Super attack and Attack potions); it does not replace herblore-supplies, which stocks its Limpwurt and Snape grass.
import { definePlan, levelAtLeast, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { WILDERNESS_MIN_FOOD } from '@conductor/lib/wilderness';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import fill from '@conductor/tasks/fill';
import herblore, { cleaning, HERBS } from '@conductor/tasks/herblore';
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
/** Failed egg visits (a player near or attacking, a stall) after which the plan stops trying eggs and carries on with the druids. */
const EGG_TRIES = 2;
const eggSpawns = { x: 3122, z: 9951, radius: 8 };
/**
 * The ground spawns of the eggs (wiki/skills/herblore.md) inside the pickup area: the only tiles an egg is taken from. The
 * wiki's sixth, (3126,9958), is left out: it lies 8.06 tiles from the area's centre, outside it.
 */
const EGG_TILES = [
    { x: 3117, z: 9951 },
    { x: 3118, z: 9948 },
    { x: 3119, z: 9949 },
    { x: 3128, z: 9956 },
    { x: 3129, z: 9954 },
];
/** What may be worn into the Wilderness: cheap gear (the plan has no way to bank worn items). */
const CHEAP_PREFIXES = [
    'bronze ',
    'iron ',
    'steel ',
    'black ',
    'mithril ',
    'leather ',
    'hard leather ',
    'studded ',
    'wooden ',
];
/** Names that pass a prefix but are worth losing a PvP death for: dragonhide ("Black d'hide"), masks, anything dragon. */
const COSTLY = /d'hide|dragon|mask|helm of|amulet/i;
/** Accepted on purpose: bronze to mithril metal gear, plain, studded and hard leather, wooden items, and the Coif. */
const cheapGear = (name: string) =>
    !COSTLY.test(name) && (name === 'Coif' || CHEAP_PREFIXES.some(p => name.toLowerCase().startsWith(p)));
const LOOT = ['Herb', 'Vial of water'];

/** The potions that share a secondary: their leaves, best potion first, and the secondary's item name. */
interface Group {
    key: string;
    leaves: string[];
    /** The Herblore level of each leaf's finished potion, in `leaves` order. */
    levels: number[];
    secondary: string;
    pairs: { unf: string; secondary: string }[];
}
const group = (key: string, secondary: string, leaves: [item: string, unf: string, level: number][]): Group => ({
    key,
    secondary,
    leaves: leaves.map(([item]) => item),
    levels: leaves.map(([, , level]) => level),
    pairs: leaves.map(([, unf]) => ({ unf, secondary })),
});
/** Super strength 3,125 XP, Fishing 2,812, Super attack 2,500, Prayer 2,187, Restore 1,562, Strength 1,250, Attack 625. */
const GROUPS: Group[] = [
    group('limpwurt', 'Limpwurt root', [
        ['Kwuarm', 'kwuarm', 55],
        ['Tarromin', 'tarromin', 12],
    ]),
    group('snape', 'Snape grass', [
        ['Avantoe', 'avantoe', 50],
        ['Ranarr weed', 'ranarr', 38],
    ]),
    group('newt', 'Eye of newt', [
        ['Irit leaf', 'irit', 45],
        ['Guam leaf', 'guam', 3],
    ]),
    group('eggs', EGGS, [['Harralander', 'harralander', 22]]),
];
const pairs = GROUPS.flatMap(g => g.pairs);
const NEWT = GROUPS.find(g => g.key === 'newt')!;
const phaseNames = GROUPS.map(g => `batch-${g.key}`);
/** The phases of the potion leg: while the last run was one of these, the leg goes on below BREW_AT. */
const LEG = ['brew', 'stash', 'fill', 'buy', 'strip', ...phaseNames];

const food = (v: PlanView) => v.inv(FOOD);
/** The last run was the eggs and did not end done (a player near or attacking, a threat, a stall): back to the bank, not on to the druids. */
const eggsFailed = (v: PlanView) => v.last?.phase === 'eggs' && v.last.status !== 'done';
const below = (v: PlanView) => v.z > 9000;
/** A grimy herb in the pack that the Herblore level lets the bot clean (every grimy herb is named "Herb": told apart by id). */
const cleanable = (v: PlanView) =>
    v.state.inventory.some(i => HERBS.some(h => h.grimy === i.id && h.cleanLevel <= v.level('Herblore')));
const packFull = (v: PlanView) => v.free <= 1;
const water = (v: PlanView) => v.inv('Vial of water');
const eggsBanked = (v: PlanView) => v.bank(EGGS) ?? 0;
const banked = (v: PlanView, items: string[]) => items.reduce((n, i) => n + (v.bank(i) ?? 0), 0);
/** The group's leaves whose finished potion the Herblore level makes. */
const makeable = (v: PlanView, g: Group) => g.leaves.filter((_, i) => g.levels[i]! <= v.level('Herblore'));
/** The potions a group can make from the bank: the Eye of newt is bought, so only the leaves bound it. */
const potential = (v: PlanView, g: Group) => {
    const leaves = banked(v, makeable(v, g));
    return g === NEWT ? leaves : Math.min(leaves, v.bank(g.secondary) ?? 0);
};
const totalPotential = (v: PlanView) => GROUPS.reduce((n, g) => n + potential(v, g), 0);
/** The group a batch is withdrawn for: the one with the most potions to make, the best potion first on a tie. */
const richest = (v: PlanView): Group | undefined => {
    let best: Group | undefined;
    for (const g of GROUPS)
        if (potential(v, g) >= MIN_BATCH && potential(v, g) > (best ? potential(v, best) : 0)) best = g;
    return best;
};
const brewable = (v: PlanView) =>
    water(v) > 0 && GROUPS.some(g => v.inv(g.secondary) > 0 && makeable(v, g).some(l => v.inv(l) > 0));
const brewing = (v: PlanView) =>
    !below(v) &&
    !cleanable(v) &&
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
        (v: PlanView) => {
            const leaves = makeable(v, g);
            return {
                area: edgevilleBank,
                depositAllExcept: ['Coins'],
                withdraw: [
                    ...leaves.map((leaf, i) => ({
                        item: leaf,
                        count: BATCH,
                        upTo: true,
                        ...(i > 0 ? { fillTo: { items: leaves, count: BATCH } } : {}),
                    })),
                    { item: 'Vial of water', count: BATCH, upTo: true },
                    { item: g.secondary, count: BATCH, upTo: true },
                ],
            };
        },
        {
            name: `batch-${g.key}`,
            keeps: ['Coins'],
            when: v => brewing(v) && !needs(v) && !brewable(v) && v.inv('Vial') === 0 && richest(v) === g,
        },
    );

/** The pack holds something that is neither the food nor the Coins kit: loot or a leftover to bank before the trip. */
const stray = (v: PlanView) => v.state.inventory.some(i => i.name !== FOOD && i.name !== 'Coins');

export default definePlan({
    name: 'herblore-edgeville-full',
    description:
        'Herblore: chaos druid herbs in the Edgeville Dungeon (Wilderness level 1-4), cleaned and banked at Edgeville; every potion a stocked secondary allows (Attack, Super attack, Restore, Strength, Super strength, Prayer, Fishing)',
    until: v => v.level('Herblore') >= 99,
    bankNeeds: [{ item: FOOD, count: CARRY_FOOD }],
    kit: [{ item: 'Coins', count: COINS }],
    // Combat 60+ is for the way and the dungeon (Wilderness skeletons, spiders and giants on the trip, the dungeon's own
    // hazards), not for the level-13 chaos druids.
    requires: {
        'combat level 60+': v => (v.state.player?.combatLevel ?? 0) >= 60,
        // The lowest potion made (Attack from Guam, with Eye of newt).
        ...levelAtLeast('Herblore', 3),
        'only cheap gear worn': v => v.state.equipment.every(e => cheapGear(e.name)),
    },
    phases: [
        phase(
            herblore,
            { mode: 'all', pairs },
            { name: 'brew', when: v => brewing(v) && brewable(v), onFail: 'continue' },
        ),
        phase(
            herblore,
            { mode: 'clean' },
            { name: 'clean', when: v => !below(v) && cleanable(v) && v.last?.phase !== 'clean', onFail: 'continue' },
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
            {
                area: eggSpawns,
                items: [{ item: EGGS, count: EGG_HOLD }],
                spawns: EGG_TILES,
                wilderness: true,
                maxWaitTicks: 60,
            },
            {
                name: 'eggs',
                when: v =>
                    below(v) &&
                    food(v) >= MIN_FOOD &&
                    eggsBanked(v) + v.inv(EGGS) < EGG_WANT &&
                    // Restore (Harralander + eggs) needs Herblore 22; the trip is a detour dropped after EGG_TRIES failed visits.
                    v.level('Herblore') >= 22 &&
                    v.count('eggs-failed') < EGG_TRIES &&
                    v.last?.phase === 'to-druids',
                counts: r => (r.status === 'done' ? [] : ['eggs-failed']),
                maxFails: EGG_TRIES + 1,
                // A player near or attacking (codes players-near, attacked) is not for the druids to settle: flee to the bank.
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
                when: v => below(v) && food(v) >= 1 && v.last?.phase === 'eggs' && v.last.status === 'done',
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
                when: v => below(v) && food(v) >= MIN_FOOD && !packFull(v) && !eggsFailed(v),
                until: v => food(v) < MIN_FOOD,
            },
        ),
        phase(
            travel,
            { to: { x: edgevilleBank.x, z: edgevilleBank.z }, tolerance: 4, wilderness: true, flee: true, minFood: 1 },
            {
                name: 'to-bank',
                carry: cleaning(),
                when: v => below(v) && (packFull(v) || food(v) < MIN_FOOD || eggsFailed(v)),
            },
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
                        // Top the food up only while the bank still holds some, else it would repeat at 3 food.
                        (food(v) < CARRY_FOOD && (v.bank(FOOD) ?? 1) > 0) ||
                        (stray(v) && v.last?.phase !== 'bank') ||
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
