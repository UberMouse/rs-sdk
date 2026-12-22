// Herblore 57 -> 99 on chaos druid herbs: kill the Taverley Dungeon druids (loot herbs and the Snape grass they drop), clean the
// herbs on the walk to the Falador West bank and bank them clean. Once BREW_AT potion leaves are banked, a potion leg from the same bank: Eye
// of newt and Vials bought at Jatix (Taverley), filled at the Taverley fountain, Super attack (irit) and Attack potions (guam)
// made, and Fishing (avantoe) and Prayer potions (ranarr) from Snape grass. The grass is gathered from the two ground spawns west
// of the Crafting Guild in a trip of its own whenever more Avantoe and Ranarr leaves are banked than grass (a grass is worth ~2,400
// XP for ~15 ticks of waiting at the spawns). That trip takes leaves and Vials of water along and brews on the way: the unfinished
// potions walking there, the grass into them walking back, at no ticks of their own (a phase's `carry`). Unfinished potions a
// trip left without grass are banked and go into the next Snape grass batch. Restore (Red spiders' eggs) is Edgeville-only, and
// Limpwurt is break-even, so those herbs stay banked clean (wiki/skills/herblore.md).
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import fill from '@conductor/tasks/fill';
import herblore, { brewing as potionsOf, cleaning, HERBS, mixes } from '@conductor/tasks/herblore';
import pickup from '@conductor/tasks/pickup';
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const druids = { x: 2933, z: 9849, radius: 16 };
const faladorBank = { x: 2947, z: 3367, radius: 6 };
/** The two ground spawns of Snape grass, (2906,3297) and (2907,3295), 30-tick respawn (potions_additives.obj). */
const snapeSpawns = { x: 2906, z: 3296, radius: 4 };
const FOOD = 'Swordfish';
/** Two held, so the pack has 25 slots for herbs (a druid hits for 1-3 and the run regenerates between trips). */
const MIN_FOOD = 2;
/** Banked clean leaves a potion can be made of that start a potion leg (it runs on while the bank holds a batch). */
const BREW_AT = 27;
const BATCH = 9;
/** Leaves a batch is worth withdrawing for. */
const MIN_BATCH = 3;
/** Free slots with only the food and the coins held: anything less is loot or potions to bank. */
const PACK_FREE = 28 - MIN_FOOD - 1;
/** Vials and Eye of newt per Jatix visit: 26 slots. */
const BUY = 13;
const COINS = 400;
/** Avantoe and Ranarr leaves banked beyond the Snape grass banked that send the bot for grass (a trip is ~100 ticks of walking and banking). */
const GRASS_MIN = 9;
/** Leaves, and as many Vials of water, a grass trip takes along: with the food and coins that leaves a slot each for as much grass. */
const GRASS_KIT = 12;
/** Failed grass trips (the spawns taken, a stall) after which the plan stops gathering and carries on with the druids. */
const GRASS_TRIES = 3;
/** Ticks the pickup waits for a spawn to reappear: the spawns respawn in 30 ticks, so this is a stall. */
const GRASS_WAIT_TICKS = 90;

/** The potions that share a secondary: their leaves (best potion first), the Herblore level of each finished potion, and the secondary. */
interface Group {
    key: string;
    leaves: string[];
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
/** Fishing 2,812 XP, Super attack 2,500, Prayer 2,187, Attack 625 (brew_potion.struct x 2.5). */
const GROUPS: Group[] = [
    group('snape', 'Snape grass', [
        ['Avantoe', 'avantoe', 50],
        ['Ranarr weed', 'ranarr', 38],
    ]),
    group('newt', 'Eye of newt', [
        ['Irit leaf', 'irit', 45],
        ['Guam leaf', 'guam', 3],
    ]),
];
const SNAPE = GROUPS[0]!;
const NEWT = GROUPS[1]!;
const pairs = GROUPS.flatMap(g => g.pairs);
/** The phases of the potion leg: while the last run was one of these, the leg goes on below BREW_AT. */
const LEG = ['brew', 'stash', 'fill', 'buy', 'strip', ...GROUPS.map(g => `batch-${g.key}`)];

const food = (v: PlanView) => v.inv(FOOD);
const below = (v: PlanView) => v.z > 9000;
/** A grimy herb in the pack that the Herblore level lets the bot clean (every grimy herb is named "Herb": told apart by id). */
const cleanable = (v: PlanView) =>
    v.state.inventory.some(i => HERBS.some(h => h.grimy === i.id && h.cleanLevel <= v.level('Herblore')));
const packFull = (v: PlanView) => v.free <= 1;
const water = (v: PlanView) => v.inv('Vial of water');
const unfOf = (g: Group) => HERBS.filter(h => g.pairs.some(p => p.unf === h.key)).map(h => h.unf);
const heldOf = (v: PlanView, items: string[]) => items.reduce((n, i) => n + v.inv(i), 0);
const banked = (v: PlanView, items: string[]) => items.reduce((n, i) => n + (v.bank(i) ?? 0), 0);
/** The group's leaves whose finished potion the Herblore level makes. */
const makeable = (v: PlanView, g: Group) => g.leaves.filter((_, i) => g.levels[i]! <= v.level('Herblore'));
/** Every unfinished potion's name; the ids tell them apart, in the pack only (the plan's bank record is by name). */
const UNF = 'Unfinished potion';
/**
 * Banked unfinished potions, taken for Avantoe and Ranarr ones: a batch mixes no more than it has the secondary for, so
 * only a grass trip leaves any. The plan's bank record is by name, so another plan's count too until a batch asks for
 * them by id and gets none (`unf-foreign`). The count is never reset: from then on this run ignores banked unfinished
 * potions, any a later trip of its own leaves included (they stay banked for the next run).
 */
const bankedUnf = (v: PlanView, g: Group) => (g === SNAPE && v.count('unf-foreign') === 0 ? (v.bank(UNF) ?? 0) : 0);
/** Unfinished potions of the group held. */
const unfHeld = (v: PlanView, g: Group) => v.state.inventory.filter(i => unfOf(g).includes(i.id)).length;
/** Up to `count` of the group's unfinished potions, then of its leaves the level makes, `count` in all. */
const potionBases = (v: PlanView, g: Group, count: number) => {
    const leaves = makeable(v, g);
    const fillTo = { items: [UNF, ...leaves], count };
    return [
        ...(bankedUnf(v, g) > 0 ? [{ item: UNF, ids: unfOf(g), count, upTo: true }] : []),
        ...leaves.map(item => ({ item, count, upTo: true, fillTo })),
    ];
};
/** The potions a group can make from the bank: the Eye of newt is bought, so only the leaves bound it; the grass is gathered, so it bounds. */
const potential = (v: PlanView, g: Group) => {
    const leaves = banked(v, makeable(v, g)) + bankedUnf(v, g);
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
    GROUPS.some(g => v.inv(g.secondary) > 0 && (unfHeld(v, g) > 0 || (water(v) > 0 && heldOf(v, makeable(v, g)) > 0)));
/** On a grass trip: its potions are brewed on the walks, and the pack is the trip's until the bank run after it. */
const onTrip = (v: PlanView) => v.last?.phase === 'grass-kit' || v.last?.phase === 'grass';
const brewing = (v: PlanView) =>
    !below(v) &&
    !onTrip(v) &&
    !cleanable(v) &&
    (brewable(v) ||
        grassVials(v) ||
        totalPotential(v) >= BREW_AT ||
        (totalPotential(v) >= BATCH && v.last !== null && LEG.includes(v.last.phase)));
/** The newt group is the richest batch (so it will be made) and too few Eye of newt are banked for it. */
const newtsWanted = (v: PlanView) => richest(v) === NEWT && (v.bank('Eye of newt') ?? 99) < BATCH;
/** Too few Vials of water (or Eye of newt for the leaves that need them) banked for the next batch. */
const needs = (v: PlanView) =>
    grassVials(v) || (totalPotential(v) >= BATCH && ((v.bank('Vial of water') ?? 99) < BATCH || newtsWanted(v)));

/** Snape grass the banked and held Avantoe and Ranarr leaves and unfinished potions lack: what a grass trip is for. */
const grassShort = (v: PlanView) =>
    banked(v, makeable(v, SNAPE)) +
    heldOf(v, makeable(v, SNAPE)) +
    bankedUnf(v, SNAPE) +
    unfHeld(v, SNAPE) -
    (v.bank(SNAPE.secondary) ?? 0) -
    v.inv(SNAPE.secondary);
const grassWanted = (v: PlanView) => grassShort(v) >= GRASS_MIN && v.count('grass-failed') < GRASS_TRIES;
/** A grass trip is due and too few Vials of water are banked to brew on it: they are bought first, not more of them. */
const grassVials = (v: PlanView) => grassWanted(v) && (v.bank('Vial of water') ?? 99) < GRASS_MIN;
/** Slots the grass can take: the free ones, and one for each held leaf that goes into a Vial of water on the way. */
const grassRoom = (v: PlanView) => v.free + Math.min(heldOf(v, SNAPE.leaves), water(v));
/** The pack holds a grass trip's leaves. */
const kitted = (v: PlanView) => heldOf(v, SNAPE.leaves) + unfHeld(v, SNAPE) > 0;
/**
 * Deposits all but the Coins and takes back MIN_FOOD: food beyond that (a pack an earlier run left) would take the
 * slots a grass trip needs.
 */
const shed = { area: faladorBank, depositAllExcept: ['Coins'] };
const topUp = { item: FOOD, count: MIN_FOOD, upTo: true, fillTo: { items: [FOOD], count: MIN_FOOD } };
/** A grass trip starts from the surface with the leaves banked, never in the pack's way: the herbs are cleaned and banked first. */
const gather = (v: PlanView) =>
    !below(v) &&
    !cleanable(v) &&
    food(v) >= MIN_FOOD &&
    grassWanted(v) &&
    // A trip collects at least GRASS_MIN grass, so it needs that many slots, and one free now (the pickup's preflight).
    // The grass-kit and bank phases deposit loot and surplus food; a pack of little but surplus food waits for the druids to eat it.
    grassRoom(v) > GRASS_MIN &&
    v.free >= 1 &&
    !v.lastFailed('grass');

const batch = (g: Group) =>
    phase(
        bank,
        (v: PlanView) => {
            // No more than the secondary finishes: the rest would be mixed and banked unfinished.
            const count = Math.min(BATCH, (v.bank(g.secondary) ?? BATCH) + v.inv(g.secondary));
            return {
                area: faladorBank,
                depositAllExcept: ['Coins'],
                withdraw: [
                    ...potionBases(v, g, count),
                    { item: 'Vial of water', count, upTo: true },
                    { item: g.secondary, count, upTo: true },
                ],
            };
        },
        {
            name: `batch-${g.key}`,
            keeps: ['Coins'],
            when: v => brewing(v) && !needs(v) && !brewable(v) && v.inv('Vial') === 0 && richest(v) === g,
            // The record listed unfinished potions and the run ended holding none. It deposits the pack first and takes
            // only the group's ids, so those banked are all of other herbs.
            counts: (r, v) =>
                r.status === 'done' && bankedUnf(v, g) > 0 && v.inv(UNF) + (r.inventoryDelta[UNF] ?? 0) <= 0
                    ? ['unf-foreign']
                    : [],
        },
    );

export default definePlan({
    name: 'herblore-loop',
    description:
        'Herblore: chaos druid herbs at Taverley, cleaned and banked; Attack, Super attack, Prayer and Fishing potions from the leaves, with Snape grass gathered west of the Crafting Guild',
    until: v => v.level('Herblore') >= 99,
    bankNeeds: [{ item: FOOD, count: MIN_FOOD }],
    needs: [{ item: 'Coins', count: 100 }],
    requires: { 'combat level 60+': v => (v.state.player?.combatLevel ?? 0) >= 60 },
    phases: [
        // The potion leg: only on the surface, with a stock banked or a batch in the pack.
        phase(
            herblore,
            { mode: 'all', pairs },
            { name: 'brew', when: v => brewing(v) && brewable(v), onFail: 'continue' },
        ),
        phase(
            bank,
            { area: faladorBank, depositAllExcept: ['Coins'] },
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
            // Eye of newt only for a stock of Irit and Guam leaves: the Snape grass potions take Vials alone, so a round is 26 of them.
            (v: PlanView) => ({
                npc: 'Jatix',
                at: { x: 2899, z: 3427 },
                buy: newtsWanted(v)
                    ? [
                          { item: 'Vial', count: BUY, maxUnitPrice: 3 },
                          { item: 'Eye of newt', count: BUY, maxUnitPrice: 5 },
                      ]
                    : [{ item: 'Vial', count: 2 * BUY, maxUnitPrice: 3 }],
            }),
            {
                name: 'buy',
                when: v => brewing(v) && needs(v) && v.free >= 2 * BUY && v.runs('buy') === v.runs('stash'),
            },
        ),
        phase(
            bank,
            {
                area: faladorBank,
                depositAllExcept: ['Coins'],
                withdraw: [{ item: 'Coins', count: COINS, upTo: true, fillTo: { items: ['Coins'], count: COINS } }],
            },
            {
                name: 'strip',
                when: v => brewing(v) && needs(v) && v.free < 2 * BUY && v.runs('buy') === v.runs('stash'),
            },
        ),
        ...GROUPS.map(batch),
        // The herb leg.
        phase(
            combat,
            {
                target: 'Chaos druid',
                skill: 'Strength',
                allowMaxed: true,
                food: [FOOD],
                eatBelow: 0.5,
                area: druids,
                loot: ['Herb', SNAPE.secondary],
                onFull: 'stop',
            },
            { name: 'fight', when: v => below(v) && food(v) >= MIN_FOOD && !packFull(v) },
        ),
        phase(
            travel,
            { to: { x: faladorBank.x, z: faladorBank.z }, tolerance: 4 },
            { name: 'to-bank', carry: cleaning(), when: v => below(v) && (packFull(v) || food(v) < MIN_FOOD) },
        ),
        phase(
            herblore,
            { mode: 'clean' },
            {
                name: 'clean',
                when: v => !below(v) && cleanable(v) && v.last?.phase !== 'clean',
                onFail: 'continue',
            },
        ),
        // A grass trip's leaves and Vials of water; without either the grass is gathered alone and brewed at the bank.
        phase(
            bank,
            (v: PlanView) => {
                const vials = Math.min(GRASS_KIT, banked(v, makeable(v, SNAPE)));
                return {
                    ...shed,
                    withdraw: [
                        topUp,
                        ...potionBases(v, SNAPE, GRASS_KIT),
                        // One Vial per leaf: the unfinished potions taken (by id, so another plan's are not) need none.
                        ...(vials > 0
                            ? [
                                  {
                                      item: 'Vial of water',
                                      count: vials,
                                      upTo: true,
                                      fillTo: { items: [UNF, 'Vial of water'], count: GRASS_KIT },
                                  },
                              ]
                            : []),
                    ],
                };
            },
            {
                name: 'grass-kit',
                keeps: ['Coins'],
                when: v =>
                    gather(v) &&
                    !kitted(v) &&
                    v.last?.phase !== 'grass-kit' &&
                    bankedUnf(v, SNAPE) + Math.min(banked(v, makeable(v, SNAPE)), v.bank('Vial of water') ?? 0) >=
                        MIN_BATCH,
            },
        ),
        phase(
            bank,
            { ...shed, withdraw: [topUp] },
            {
                name: 'bank',
                carry: potionsOf(SNAPE.pairs),
                when: v =>
                    !below(v) &&
                    // Off to the grass with its leaves: they are the trip's, not loot to bank.
                    !(kitted(v) && gather(v)) &&
                    (v.free < PACK_FREE - Math.max(0, food(v) - MIN_FOOD) ||
                        food(v) < MIN_FOOD ||
                        v.runs('bank') === 0),
            },
        ),
        // Snape grass for the banked Avantoe and Ranarr: pick up at the spawns (one slot kept free); the bank phase then banks it because the pack is below PACK_FREE.
        phase(
            pickup,
            (v: PlanView) => ({
                area: snapeSpawns,
                items: [
                    {
                        item: SNAPE.secondary,
                        tiles: ITEM_SPAWNS['Snape grass'],
                        count: v.inv(SNAPE.secondary) + Math.min(grassShort(v), grassRoom(v) - 1),
                    },
                ],
                maxWaitTicks: GRASS_WAIT_TICKS,
                ignoreAttackers: true,
            }),
            {
                name: 'grass',
                carry: mixes(SNAPE.pairs),
                when: gather,
                counts: r => (r.status === 'done' ? [] : ['grass-failed']),
                maxFails: GRASS_TRIES + 1,
                // The spawns taken or a stall is not the plan's end: back to the druids, the trip is tried again after the next bank.
                onFail: 'continue',
            },
        ),
        phase(
            travel,
            { to: { x: druids.x, z: druids.z }, tolerance: 6 },
            { name: 'to-druids', when: v => !below(v) && food(v) >= MIN_FOOD },
        ),
    ],
});
