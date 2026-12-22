// Magic and Smithing to 99 with no bank: mine 25 iron at Port Khazard, superheat it between the rocks and on the run to
// the Yanille anvil, smith 5 platebodies, and high-alch them on the run back. A loop is about 265 ticks (measured
// 2026-12-23, conductor4w5, 200 ms ticks) against 360 for the same ore banked at Yanille, superheated at Varrock West and
// alched in a leg of its own.
//
// The pack is Rune pickaxe, Hammer, Nature runes and 25 ore, the Staff of fire worn, so the alched coins have no slot
// for the last ore: they are dropped as it is mined and picked up on the way back, about 95 ticks later (another player
// sees them from 100, and they vanish at 200). Every phase reads the pack and the position, so a restart goes on from
// wherever the bot stands; one that misses the pile loses those coins.
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { MAX_XP } from '@conductor/lib/xp';
import { MAGIC_PER_CAST, magicSmithingDone, xpOf } from '@conductor/plans/lib/ironman';
import { bankAt, upTo, wear } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import mining from '@conductor/tasks/mining';
import pickup from '@conductor/tasks/pickup';
import smithing from '@conductor/tasks/smithing';
import spellItems, { alching, heatingIron } from '@conductor/tasks/spell-items';
import travel from '@conductor/tasks/travel';

const PICK = 'Rune pickaxe';
const HAMMER = 'Hammer';
const STAFF = 'Staff of fire';
const NATURE = 'Nature rune';
const ORE = 'Iron ore';
const BAR = 'Iron bar';
const PLATE = 'Iron platebody';
const PLATE_ID = 1115;
/** What one platebody alchs for. */
const PLATE_COINS = 336;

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
const HALF_BACK = { x: 2621, z: 3116 };
/** North of here the way to the anvil starts at the rocks. */
const NEAR_ROCKS_Z = 3125;
/** Superheats the run to the anvil has time for (measured 5 from the east rocks, 6 from the west ones). */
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
/** At Smithing 99 the bars held are litter, not load. */
const toMine = (v: PlanView) => Math.max(0, loadFor(v) - (smiths(v) ? metal(v) : ore(v)));
/** Ore can still be cast. Out of runes no phase but the last forging runs, so the plan ends and the route buys more. */
const fuelled = (v: PlanView) => v.inv(NATURE) > 0;
/** The load is whole, or the bot is on its way with one (a restart), or at the anvil with part of it forged. */
const going = (v: PlanView) =>
    smiths(v) &&
    (fuelled(v) || v.inv(BAR) >= BARS_PER_PLATE) &&
    (metal(v) >= loadFor(v) || (!atMine(v) && metal(v) >= BARS_PER_PLATE));
/** Ore the run to the anvil leaves uncast. */
const castFirst = (v: PlanView) => ore(v) + toMine(v) - WALK_CASTS;

/** Only this loop's coins come in whole platebodies: a pile or a stack that does not is not dropped or taken. */
const isPlateCoins = (count: number) => count > 0 && count % PLATE_COINS === 0;
const pile = (v: PlanView) =>
    v.state.groundItems.find(g => g.name === 'Coins' && isPlateCoins(g.count) && nearSpot(v, g, 30));
const GEM = '^uncut ';
const KIT = [PICK, HAMMER, NATURE, ORE, BAR, PLATE];
/** Something in the pack the loop has no slot for (the runes of the Guild visit, the coins it left): banked first. */
const cluttered = (v: PlanView) =>
    v.state.inventory.some(
        i =>
            !KIT.includes(i.name) &&
            i.name !== STAFF &&
            !new RegExp(GEM, 'i').test(i.name) &&
            !(i.name === 'Coins' && isPlateCoins(i.count)),
    );
/** Held, worn or banked; not yet known while the bank has not been seen. */
const has = (item: string) => (v: PlanView) => v.held(item) > 0 || v.bank(item) !== 0;

const castOre = { spell: 'superheat' as const, item: `^${ORE}$` };
const iron = { rock: 'iron' as const, onFull: 'stop' as const, area: mine };
const carry = [...alching([PLATE_ID]), ...heatingIron()];

export default definePlan({
    name: 'khazard-platebodies',
    method: 'iron-khazard-superheat-platebody-alch',
    description:
        'Iron at Port Khazard superheated between the rocks, platebodies at the Yanille anvil alched on the run back: no bank, to Magic and Smithing 99',
    bankNeeds: [PICK, HAMMER, STAFF, NATURE].map(item => ({ item })),
    // the platebodies of the last forging are alched where the bot stands
    until: v => magicSmithingDone(v) && (v.inv(PLATE) === 0 || v.inv(NATURE) === 0),
    progress: v => `${xpOf(v, 'Magic')}|${xpOf(v, 'Smithing')}|${xpOf(v, 'Mining')}`,
    requires: {
        ...levelAtLeast('Magic', 55),
        ...levelAtLeast('Smithing', 33),
        ...levelAtLeast('Mining', 41),
        [`${PICK} held or banked`]: has(PICK),
        [`${HAMMER} held or banked`]: has(HAMMER),
        [`${STAFF} worn, held or banked`]: has(STAFF),
        'Nature runes held or banked': v => has(NATURE)(v) || (ore(v) === 0 && v.inv(BAR) >= BARS_PER_PLATE),
    },
    phases: [
        wear('wield-fire', [STAFF], v => v.inv(STAFF) > 0),
        phase(
            spellItems,
            { spell: 'high-alchemy', item: `^${PLATE}$` },
            { name: 'alch-last', when: magicSmithingDone },
        ),
        bankAt(
            'fetch',
            yanilleBank,
            { keep: KIT, take: [upTo(PICK, 1), upTo(HAMMER, 1), upTo(STAFF, 1), upTo(NATURE, 2000)] },
            v =>
                cluttered(v) ||
                v.held(PICK) === 0 ||
                v.inv(HAMMER) === 0 ||
                v.held(STAFF) === 0 ||
                (v.inv(NATURE) === 0 && v.bank(NATURE) !== 0),
        ),
        // What the run was too short for: the five platebodies are one batch of the anvil's Make 5.
        phase(spellItems, castOre, {
            name: 'cast-rest',
            when: v => smiths(v) && atAnvil(v) && ore(v) > 0 && v.inv(NATURE) > 0,
        }),
        phase(
            smithing,
            { mode: 'smith', bar: 'iron', product: 'platebody', quantity: 5, area: anvil },
            { name: 'smith', when: v => smiths(v) && atAnvil(v) && v.inv(BAR) >= BARS_PER_PLATE },
        ),
        // The casts the run to the anvil has no time for, before the coins are dropped for the last ore.
        phase(spellItems, v => ({ ...castOre, count: Math.min(ore(v), castFirst(v)) }), {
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
        phase(
            travel,
            v => ({
                to: { x: 2630, z: 3139 },
                tolerance: 2,
                waypoints: v.z < HALF_BACK.z ? [HALF_BACK, PAST_EDGES] : [],
            }),
            {
                name: 'to-mine',
                when: v => fuelled(v) && !nearSpot(v, mine, 11),
                carry: alching([PLATE_ID]),
                settle: false,
            },
        ),
        phase(
            pickup,
            v => {
                const p = pile(v)!;
                return {
                    area: { x: p.x, z: p.z, radius: 2 },
                    items: [{ item: 'Coins', count: v.coins + p.count }],
                    maxWaitTicks: 1,
                };
            },
            // more than the last ore still to mine: not the pile just dropped for it
            {
                name: 'take-coins',
                when: v => pile(v) !== undefined && v.free > 0 && toMine(v) > 1,
                onFail: 'continue',
                maxFails: 5,
            },
        ),
        phase(
            mining,
            v => ({ ...iron, count: toMine(v), makeRoom: smiths(v) ? ['^coins$', GEM] : [`^${BAR}$`, GEM] }),
            { name: 'last-ore', when: v => fuelled(v) && v.full && toMine(v) > 0 },
        ),
        phase(mining, v => ({ ...iron, count: toMine(v) }), {
            name: 'mine',
            when: v => fuelled(v) && toMine(v) > 0,
            carry,
        }),
    ],
});
