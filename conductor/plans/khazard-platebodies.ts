// Magic and Smithing to 99: mine iron at Port Khazard, superheat it between the rocks and on the run to the Yanille
// anvil, smith 5 platebodies, and high-alch them on the run back.
//
// The pack is the pickaxe, Hammer, Nature runes and 25 iron, the Staff of fire worn, so the alched coins take one ore's
// slot. They are never dropped: 24 are mined, the coins go into the Yanille bank on the way, and the 25th is a bar from
// there (9 ticks more than straight to the anvil, less the 3 a pile took to pick up). Those spare bars are one load made
// first, while there are no coins yet. With none left it forges what 24 give and keeps the coins. Natures too few for the
// bars still to make all go on ore: the platebodies are dropped on the run back instead. Every phase reads the
// pack, the bank and the position, so a restart goes on from wherever the bot stands.
import { type ItemSpec, toKeep } from '@conductor/lib/intents';
import type { HeldRecipe } from '@conductor/actions/held-queue';
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { COUNTER_TICKS } from '@conductor/lib/restock';
import { MAX_XP } from '@conductor/lib/xp';
import { barsShort, GUILD_STORE, MAGIC_PER_CAST, magicSmithingDone, owned, xpOf } from '@conductor/plans/lib/ironman';
import { upTo, wear } from '@conductor/plans/lib/phases';
import { nearSpot, seesShelf } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';
import mining from '@conductor/tasks/mining';
import shop from '@conductor/tasks/shop';
import smithing from '@conductor/tasks/smithing';
import spellItems, { alching, heatingIron } from '@conductor/tasks/spell-items';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';
import { GOOD_PICK } from '@conductor/plans/buy-pickaxe';
import { IRON_PLATEBODY } from '@conductor/plans/lib/named';

/** A Rune pickaxe, with which the loop was measured, or an Adamant one, a tick slower; the route's own leg buys it again after a death. */
const PICK = GOOD_PICK;
const HAMMER = 'Hammer';
const STAFF = 'Staff of fire';
const NATURE = 'Nature rune';
const ORE = 'Iron ore';
const BAR = 'Iron bar';
const PLATE = IRON_PLATEBODY;
const PLATE_ID = 1115;

/** West rocks (2628,3140), (2628,3141), (2627,3142); east (2634,3136), (2638,3138); four more to the north-west. */
const mine = { x: 2631, z: 3142, radius: 11 };
const anvil = { ...place('anvil:yanille', { near: { x: 2613, z: 3080 } }).area(4) };
const ANVIL_SIDE = { x: 2613, z: 3081 };
/** Level 0 named: the plan may start in the Magic Guild (floor 1). */
const yanilleBank = { ...place('bank:yanille-bank').area(3), level: 0 };

/**
 * Tiles to run by. A carried cast keeps clear of map-square edges (x 2624 and z 3136, both beside the rocks), so the
 * way crosses the two of them together at the rocks' end, and each click is as long as a walk's leg gets.
 */
const PAST_EDGES = { x: 2621, z: 3131 };
/** From the east rocks that corner is 4 ticks round. */
const EAST_WAY = { x: 2620, z: 3114 };
const EAST_OF = 2630;
const BY_BANK = { x: 2607, z: 3097 };
const BANK_SIDE = { x: 2613, z: 3092 };
const HALF_BACK = { x: 2621, z: 3116 };
/** North of here the way to the anvil starts at the rocks. */
const NEAR_ROCKS_Z = 3125;
/** Superheats the run to the anvil or the bank has time for (measured 5 from the east rocks, 6 from the west ones). */
const WALK_CASTS = 6;

const FULL_LOAD = 25;
const BARS_PER_PLATE = 5;
/** Smithing XP of a superheated ore, and of a platebody. */
const HEAT_XP = 312.5;
const PLATE_XP = 3125;

const ore = (v: PlanView) => v.inv(ORE);
const metal = (v: PlanView) => ore(v) + v.inv(BAR);
const atMine = (v: PlanView) => nearSpot(v, mine, 14);
const atAnvil = (v: PlanView) => nearSpot(v, anvil, 6);
const smiths = (v: PlanView) => v.level('Smithing') < 99;

/**
 * Ore and bars a loop takes to the anvil: 25, or on the last one only what reaches Smithing 99 (and Magic 99, when that
 * takes more). At Smithing 99 the ore left to cast for Magic.
 */
export function loadFor(v: PlanView): number {
    const casts = Math.max(0, Math.ceil((MAX_XP - xpOf(v, 'Magic')) / MAGIC_PER_CAST));
    if (!smiths(v)) return Math.min(FULL_LOAD, casts);
    const short = MAX_XP - xpOf(v, 'Smithing');
    let plates = 1;
    const pays = (n: number) => HEAT_XP * Math.max(0, n * BARS_PER_PLATE - v.inv(BAR)) + PLATE_XP * n;
    while (plates * BARS_PER_PLATE < FULL_LOAD && pays(plates) < short) plates++;
    return Math.max(plates * BARS_PER_PLATE, Math.min(FULL_LOAD, casts + v.inv(BAR)));
}
/** Bars the bank has to spare. The last one is Dunstan's (plans/death-plateau.ts), which the next part takes. */
const spares = (v: PlanView) => Math.max(0, (v.bank(BAR) ?? 0) - 1);
/** Full loads to Smithing 99, each its casts and its platebodies. */
const loopsLeft = (v: PlanView) =>
    smiths(v)
        ? Math.ceil((MAX_XP - xpOf(v, 'Smithing')) / (FULL_LOAD * HEAT_XP + (FULL_LOAD / BARS_PER_PLATE) * PLATE_XP))
        : 0;
/** Below this many loops the trip that makes the spares costs more than the platebodies 24 iron leave out. */
const STOCK_PAYS = 6;
/** Spare bars are made next: none are banked, enough loops are left to use them, and no whole load is held or forged. */
const stocking = (v: PlanView) =>
    fuelled(v) &&
    v.bank(BAR) !== undefined &&
    spares(v) === 0 &&
    loopsLeft(v) >= STOCK_PAYS &&
    metal(v) < FULL_LOAD &&
    !atAnvil(v);
/** The iron a load is mined to: all of it, one less with coins in the last slot, or for the spares one a later loop. */
const mineTo = (v: PlanView) =>
    Math.min(stocking(v) ? loopsLeft(v) - 1 : loadFor(v), v.coins > 0 || stocking(v) ? FULL_LOAD - 1 : FULL_LOAD);
/** At Smithing 99 the bars held are litter, not load. */
const toMine = (v: PlanView) => Math.max(0, mineTo(v) - (smiths(v) ? metal(v) : ore(v)));
/** Ore can still be cast. Out of runes only the bars held are forged, so the plan ends and the route buys more. */
const fuelled = (v: PlanView) => v.inv(NATURE) > 0;
/** The load is whole, or the bot is on its way with one (a restart), or at the anvil with part of it forged. */
const going = (v: PlanView) =>
    smiths(v) &&
    (fuelled(v) ? metal(v) >= mineTo(v) || (!atMine(v) && metal(v) >= BARS_PER_PLATE) : v.inv(BAR) >= BARS_PER_PLATE);
const atBank = (v: PlanView) => v.within(yanilleBank);
/** A load goes by the bank: to leave the spares there, or the coins for one of them (or to see whether it has one). */
const byBank = (v: PlanView) =>
    going(v) &&
    !atAnvil(v) &&
    (stocking(v) ||
        // at the bank with the coins gone: it had not been seen before they went in
        (fuelled(v) &&
            (v.coins > 0 || atBank(v)) &&
            metal(v) === FULL_LOAD - 1 &&
            loadFor(v) === FULL_LOAD &&
            (spares(v) > 0 || v.bank(BAR) === undefined)));
/** Ore the run to the anvil leaves uncast. */
const castFirst = (v: PlanView) => ore(v) + toMine(v) - WALK_CASTS;

const GEM = '^uncut ';
const KIT = [HAMMER, NATURE, ORE, BAR, PLATE];
/**
 * What a death took and no bank holds is bought again: the Hammer at the general store by the mine (1 coin), the Staff of
 * fire at the Magic Guild by the bank (1,500). The Rune pickaxe is the route's own leg.
 */
const gone = (v: PlanView, item: string) => v.held(item) === 0 && v.bank(item) === 0;
const HAMMER_COINS = 10;
const STAFF_COINS = 2_000;
/** The coins the Hammer and staff cost that are gone. */
export const shopping = (v: PlanView) => (gone(v, HAMMER) ? HAMMER_COINS : 0) + (gone(v, STAFF) ? STAFF_COINS : 0);
/** Level 0 named: the staff bought just before leaves the bot on the Guild's floor 1. */
const KHAZARD_STORE = { x: 2655, z: 3152, level: 0 };
/** Something in the pack the loop has no slot for (the runes of the Guild visit): banked first. */
const cluttered = (v: PlanView) =>
    v.state.inventory.some(
        i =>
            !KIT.includes(i.name) &&
            i.name !== toKeep(PICK, v) &&
            i.name !== STAFF &&
            i.name !== 'Coins' &&
            !new RegExp(GEM, 'i').test(i.name),
    );
/** Held, worn or banked; not yet known while the bank has not been seen. */
const has = (item: ItemSpec) => (v: PlanView) => v.held(item) > 0 || v.bank(item) !== 0;
const hasOrBuys = (item: string, coins: number) => (v: PlanView) => has(item)(v) || owned(v, 'Coins') >= coins;
/** In the bank, or it has not been seen. */
const banked = (v: PlanView, item: ItemSpec) => v.held(item) === 0 && v.bank(item) !== 0;

/** Every rune is cast and every bar forged, short of the 99s: the Guild's shelf was. */
const noNatures = (v: PlanView) => gone(v, NATURE) && !going(v) && !magicSmithingDone(v);

/** Nor any staff at the Guild, its waits used up: the ore cannot be heated, and the bars held are forged first. */
const noStaff = (v: PlanView) =>
    !v.waitsOut && gone(v, STAFF) && v.count('buy-staff') > 0 && !going(v) && !magicSmithingDone(v);

/**
 * The platebodies held are alched: the Natures cover them on top of the ore still to cast. When they do not, an ore's cast
 * is worth more than the 336 coins (20 ticks of knights, and the furnace takes 27 a bar).
 */
const alchs = (v: PlanView) => v.inv(PLATE) === 0 || v.inv(NATURE) >= barsShort(v) + v.inv(PLATE);
const drops = (v: PlanView) => !alchs(v);

/** The last runes may be fewer than the ore: a cast without one fails the run. */
const castable = (v: PlanView) => Math.min(ore(v), v.inv(NATURE));
const castOre = { spell: 'superheat' as const, item: `^${ORE}$` };
const iron = { rock: 'iron' as const, onFull: 'stop' as const, area: mine };
const alchPlates = alching([PLATE_ID]);
const dropPlates: HeldRecipe[] = [{ label: 'drop plates', use: PLATE_ID, skill: 'Smithing', level: 1, drop: true }];

const backToMine = (v: PlanView) => ({
    to: { x: 2630, z: 3139 },
    tolerance: 2,
    waypoints: v.z < HALF_BACK.z ? [HALF_BACK, PAST_EDGES] : [],
});

export default definePlan({
    name: 'khazard-platebodies',
    method: 'iron-khazard-superheat-platebody-alch',
    description:
        'Iron at Port Khazard superheated between the rocks, platebodies at the Yanille anvil alched on the run back, to Magic and Smithing 99',
    bankNeeds: [{ item: PICK }],
    // the platebodies of the last forging are alched where the bot stands
    until: v => magicSmithingDone(v) && (v.inv(PLATE) === 0 || v.inv(NATURE) === 0),
    deadEnds: { 'no-natures': noNatures, 'no-staff': noStaff },
    progress: v => `${xpOf(v, 'Magic')}|${xpOf(v, 'Smithing')}|${xpOf(v, 'Mining')}`,
    requires: {
        ...levelAtLeast('Magic', 55),
        ...levelAtLeast('Smithing', 33),
        ...levelAtLeast('Mining', 41),
        'a Rune or Adamant pickaxe held or banked': has(PICK),
        [`${HAMMER}, or ${HAMMER_COINS} coins for one`]: hasOrBuys(HAMMER, HAMMER_COINS),
        [`${STAFF}, or ${STAFF_COINS} coins for one`]: hasOrBuys(STAFF, STAFF_COINS),
    },
    phases: [
        // A dead end (`deadEnds`), before all else: no trip for a kit it has no use for.
        phase(wait, { ticks: 1 }, { name: 'dead-end', when: v => noNatures(v) || noStaff(v) }),
        wear('wield-fire', [STAFF], v => v.inv(STAFF) > 0),
        phase(
            spellItems,
            { spell: 'high-alchemy', item: `^${PLATE}$` },
            { name: 'alch-last', when: magicSmithingDone },
        ),
        phase(
            bank,
            v => ({
                area: yanilleBank,
                depositAllExcept: [PICK, ...KIT, ...(shopping(v) ? ['Coins'] : [])],
                withdraw: [
                    // only what is neither held nor worn: a second Hammer would keep the last ore's slot
                    PICK,
                    ...[HAMMER, STAFF].filter(item => v.held(item) === 0).map(item => upTo(item, 1)),
                    upTo(NATURE, 2000),
                    ...(shopping(v) ? [upTo('Coins', shopping(v))] : []),
                ],
            }),
            {
                name: 'fetch',
                obtains: [PICK, HAMMER, STAFF, NATURE, 'Coins'],
                when: v =>
                    cluttered(v) ||
                    [PICK, HAMMER, STAFF, NATURE].some(item => banked(v, item)) ||
                    (v.coins < shopping(v) && v.bank('Coins') !== 0),
            },
        ),
        // The bank may hold several Hammers; with two in the pack the load never fits and nothing is left to do.
        phase(items, v => ({ drop: [{ item: `^${HAMMER}$`, count: v.inv(HAMMER) - 1 }] }), {
            name: 'drop-spare-hammer',
            when: v => v.inv(HAMMER) > 1,
        }),
        phase(
            travel,
            { to: GUILD_STORE, tolerance: 3 },
            {
                name: 'to-guild',
                when: v => gone(v, STAFF) && !v.within({ ...GUILD_STORE, radius: 6 }),
            },
        ),
        phase(
            shop,
            // Two on the shelf, one back in 1,000 ticks. With all else at 99 the route has only this left and asks again and again.
            v => ({
                npc: 'Magic Store owner',
                buy: [{ item: STAFF, count: 1, maxUnitPrice: STAFF_COINS }],
                patience: v.level('Slayer') >= 99 && !smiths(v) ? COUNTER_TICKS : 1_050,
            }),
            {
                name: 'buy-staff',
                when: v => gone(v, STAFF),
                onFail: 'continue',
                counts: seesShelf('buy-staff'),
            },
        ),
        phase(
            shop,
            { npc: 'Shop keeper', at: KHAZARD_STORE, buy: [{ item: HAMMER, count: 1, maxUnitPrice: HAMMER_COINS }] },
            { name: 'buy-hammer', when: v => gone(v, HAMMER) },
        ),
        // What the run was too short for: the five platebodies are one batch of the anvil's Make 5.
        phase(spellItems, v => ({ ...castOre, count: castable(v) }), {
            name: 'cast-rest',
            when: v => smiths(v) && ore(v) > 0 && v.inv(NATURE) > 0 && (atAnvil(v) || (atBank(v) && stocking(v))),
        }),
        phase(
            smithing,
            { mode: 'smith', bar: 'iron', product: 'platebody', quantity: 5, area: anvil },
            { name: 'smith', when: v => smiths(v) && atAnvil(v) && v.inv(BAR) >= BARS_PER_PLATE },
        ),
        // The casts the run to the anvil has no time for, with the load whole.
        phase(spellItems, v => ({ ...castOre, count: Math.min(castable(v), castFirst(v)) }), {
            name: 'cast',
            when: v =>
                smiths(v) &&
                atMine(v) &&
                (v.full || toMine(v) === 0) &&
                ore(v) > 0 &&
                castFirst(v) > 0 &&
                v.inv(NATURE) > 0,
        }),
        phase(
            travel,
            v => ({
                to: BANK_SIDE,
                tolerance: 3,
                waypoints: v.z < NEAR_ROCKS_Z ? [] : [v.x > EAST_OF ? EAST_WAY : PAST_EDGES],
            }),
            { name: 'to-bank', when: v => byBank(v) && !atBank(v), carry: heatingIron(), settle: false },
        ),
        phase(
            bank,
            v =>
                stocking(v)
                    ? { area: yanilleBank, depositAllExcept: [PICK, HAMMER, NATURE, PLATE] }
                    : {
                          area: yanilleBank,
                          deposit: v.coins > 0 ? [{ item: 'Coins' }] : [],
                          // Dunstan's stays: a bank not seen yet is asked again once it is
                          withdraw: spares(v) > 0 ? [upTo(BAR, 1)] : [],
                      },
            { name: 'swap', when: byBank },
        ),
        phase(
            travel,
            v => ({
                to: ANVIL_SIDE,
                tolerance: 3,
                waypoints: v.z < NEAR_ROCKS_Z ? [] : [v.x > EAST_OF ? EAST_WAY : PAST_EDGES, BY_BANK],
            }),
            // not settled: the task that follows clicks while the bot still runs
            { name: 'to-anvil', when: going, carry: heatingIron(), settle: false },
        ),
        // At Smithing 99 the bars are dropped and only Magic is left.
        phase(spellItems, castOre, {
            name: 'cast-all',
            when: v => !smiths(v) && ore(v) > 0 && v.inv(NATURE) > 0 && (v.full || toMine(v) === 0),
        }),
        phase(travel, backToMine, {
            name: 'to-mine',
            when: v => fuelled(v) && !nearSpot(v, mine, 11) && alchs(v),
            carry: alchPlates,
            settle: false,
        }),
        phase(travel, backToMine, {
            name: 'to-mine-dropping',
            when: v => fuelled(v) && !nearSpot(v, mine, 11),
            carry: dropPlates,
            settle: false,
        }),
        phase(items, { drop: [{ item: `^${PLATE}$` }] }, { name: 'drop-rest', when: v => fuelled(v) && drops(v) }),
        // A platebody neither the run back nor the rocks had a run long enough for would keep the last ore's slot.
        phase(
            spellItems,
            { spell: 'high-alchemy', item: `^${PLATE}$` },
            { name: 'alch-rest', when: v => fuelled(v) && v.full && toMine(v) > 0 && v.inv(PLATE) > 0 },
        ),
        // A gem took an ore's slot.
        phase(mining, v => ({ ...iron, count: toMine(v), makeRoom: smiths(v) ? [GEM] : [`^${BAR}$`, GEM] }), {
            name: 'last-ore',
            when: v => fuelled(v) && v.full && toMine(v) > 0,
        }),
        phase(mining, v => ({ ...iron, count: toMine(v) }), {
            name: 'mine',
            when: v => fuelled(v) && toMine(v) > 0,
            carry: [...alchPlates, ...heatingIron()],
        }),
    ],
});
