// Herblore 57 -> 99 on chaos druid herbs: kill the Taverley Dungeon druids (loot herbs and the Snape grass they drop), clean the
// herbs at the Falador West bank and bank them clean. Once BREW_AT potion leaves are banked, a potion leg from the same bank: Eye
// of newt and Vials bought at Jatix (Taverley), filled at the Taverley fountain, Super attack (irit) and Attack potions (guam)
// made, and Fishing (avantoe) and Prayer potions (ranarr) from Snape grass. The grass is gathered from the two ground spawns west
// of the Crafting Guild in a trip of its own whenever more Avantoe and Ranarr leaves are banked than grass (a grass is worth ~2,400
// XP for ~15 ticks of waiting at the spawns); Restore (Red spiders' eggs) is Edgeville-only, and Limpwurt is break-even, so those
// herbs stay banked clean (wiki/skills/herblore.md).
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import fill from '@conductor/tasks/fill';
import herblore, { HERBS } from '@conductor/tasks/herblore';
import pickup from '@conductor/tasks/pickup';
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
const banked = (v: PlanView, items: string[]) => items.reduce((n, i) => n + (v.bank(i) ?? 0), 0);
/** The group's leaves whose finished potion the Herblore level makes. */
const makeable = (v: PlanView, g: Group) => g.leaves.filter((_, i) => g.levels[i]! <= v.level('Herblore'));
/** The potions a group can make from the bank: the Eye of newt is bought, so only the leaves bound it; the grass is gathered, so it bounds. */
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
/** The newt group is the richest batch (so it will be made) and too few Eye of newt are banked for it. */
const newtsWanted = (v: PlanView) => richest(v) === NEWT && (v.bank('Eye of newt') ?? 99) < BATCH;
/** Too few Vials of water (or Eye of newt for the leaves that need them) banked for the next batch. */
const needs = (v: PlanView) =>
    totalPotential(v) >= BATCH && ((v.bank('Vial of water') ?? 99) < BATCH || newtsWanted(v));

/** Snape grass the banked and held Avantoe and Ranarr leaves lack: what a grass trip is for. */
const grassShort = (v: PlanView) =>
    banked(v, makeable(v, SNAPE)) +
    makeable(v, SNAPE).reduce((n, l) => n + v.inv(l), 0) -
    (v.bank(SNAPE.secondary) ?? 0) -
    v.inv(SNAPE.secondary);
/** A grass trip starts from the surface with the leaves banked, never in the pack's way: the herbs are cleaned and banked first. */
const gather = (v: PlanView) =>
    !below(v) &&
    !cleanable(v) &&
    food(v) >= MIN_FOOD &&
    grassShort(v) >= GRASS_MIN &&
    // A trip collects at least GRASS_MIN grass, so it needs that many free slots; food or loot held beyond the kit (a pack left by an earlier run) leaves fewer: the next bank run clears it.
    v.free > GRASS_MIN &&
    v.count('grass-failed') < GRASS_TRIES &&
    !v.lastFailed('grass');

const batch = (g: Group) =>
    phase(
        bank,
        (v: PlanView) => {
            const leaves = makeable(v, g);
            return {
                area: faladorBank,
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
            { name: 'to-bank', when: v => below(v) && (packFull(v) || food(v) < MIN_FOOD) },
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
        phase(
            bank,
            {
                area: faladorBank,
                depositAllExcept: ['Coins', FOOD],
                withdraw: [{ item: FOOD, count: MIN_FOOD, upTo: true, fillTo: { items: [FOOD], count: MIN_FOOD } }],
            },
            {
                name: 'bank',
                when: v =>
                    !below(v) &&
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
                items: [{ item: SNAPE.secondary, count: v.inv(SNAPE.secondary) + Math.min(grassShort(v), v.free - 1) }],
                maxWaitTicks: GRASS_WAIT_TICKS,
                ignoreAttackers: true,
            }),
            {
                name: 'grass',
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
