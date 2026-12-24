// Knight's Sword prep: 2 Iron bars + a Redberry pie. Smithing 1 -> 15 on 18 bronze bars (Rimmington tin + copper, Falador furnace),
// then Rimmington iron/clay/containers, Port Sarim flour + redberries (Wydin), iron bars at the Falador furnace,
// a pie dish at the Barbarian Village wheel, dough, pie shell, uncooked pie, cooked on a Falador range.
import { PLAIN_FOOD } from '@conductor/lib/food';
import { PICKAXE } from '@conductor/lib/intents';
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { lacksToWaitFor } from '@conductor/lib/restock';
import { bareLine } from '@conductor/lib/shops';
import { buy, combine, interactUse, one, walk } from '@conductor/plans/lib/phases';
import { owned } from '@conductor/plans/lib/ironman';
import { offGround } from '@conductor/plans/lib/off-ground';
import { shopping } from '@conductor/plans/lib/shelves';
import { nearSpot } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import crafting from '@conductor/tasks/crafting';
import fill from '@conductor/tasks/fill';
import mining from '@conductor/tasks/mining';
import pickup from '@conductor/tasks/pickup';
import smithing from '@conductor/tasks/smithing';
import { REDBERRY_PIE } from '@conductor/plans/lib/named';

const FURN = { x: 2975, z: 3368, radius: 5 };
const WBANK = place('bank:falador-west-bank').area(4);
const MINE = { x: 2980, z: 3240, radius: 14 };
const SINK = { x: 2966, z: 3209, radius: 6 };
const WHEEL = place('pottery-wheel:barbarian-village').area(6);
const RANGE = place('range:asgarnia', { near: { x: 3039, z: 3366 } }).at({ tolerance: 3 });
const atMine = (v: PlanView) => nearSpot(v, MINE, MINE.radius + 30, 0);
// Ores per metal, mined and smelted in rounds: two rounds of 9 bars (2,790 XP) pass Smithing 15 (2,411 XP), and the pack
// also holds the kit's pickaxe, coins and 8 food (9 + 9 + 10 = 28 slots).
const ORES = 9;
const L15 = (v: PlanView) => v.level('Smithing') >= 15;
const water = (v: PlanView) => v.inv(/^(bucket|jug) of water$/i);
/** Bucket and Jug, empty or full: one softens the clay, the other wets the dough. Read from the pack, as a restart is. */
const CONTAINERS = 2;
const containers = (v: PlanView) => v.inv(/^(bucket|jug)( of water)?$/i);
/** A Bucket for either, should no shop have what is asked for: two of them do as well as one with a Jug. */
const ground = offGround(['Bucket'], v => Math.max(0, CONTAINERS - containers(v)), { Jug: 'Bucket' });
/** The dish the clay is for is made, or already part of the pie. */
const dished = (v: PlanView) => v.inv(/^(unfired pie dish|pie dish|pie shell|uncooked berry pie|redberry pie)$/i) > 0;
const nearRommik = (v: PlanView) => nearSpot(v, { x: 2946, z: 3205 }, 25, 0);
/** What Elemental Workshop's sewing still lacks. */
const sewing = (v: PlanView) => ['Needle', 'Thread'].filter(item => owned(v, item) === 0);
const clay = (v: PlanView) => v.inv(/^(soft )?clay$/i);
const BERRIES = 'Redberries';
const WYDIN = { npc: 'Wydin', at: { x: 3014, z: 3204 } };
/** No other shop has them: with Wydin out of them they are picked up, where they were not looked for in vain before. */
const berriesGrow = (v: PlanView) =>
    v.inv(BERRIES) === 0 && v.count(bareLine(WYDIN.npc, BERRIES)) > 0 && v.count('no-berries') === 0;
/** The flour and redberries still missing, bought once the iron ore is mined. */
const groceries = (v: PlanView) => ['Pot of flour', BERRIES].filter(item => v.inv(item) === 0);
/** Free slots the tools take only with: their own two, the clay, the groceries and four ore. */
const SEWING_ROOM = 9;

export default definePlan({
    name: 'ks-prep',
    description: "Knight's Sword prep: Smithing 15 via bronze, 2 iron bars, Redberry pie",
    until: v => v.inv(REDBERRY_PIE) > 0 && v.inv('Iron bar') >= 2,
    // The pickaxe mines the tin, copper, clay and iron; the coins buy the bucket or jug, flour and redberries; the food is for
    // the walk in from Seers' Village over the White Wolf Mountain pass (Ice warriors, wolves).
    kit: [{ item: PICKAXE }, { item: 'Coins', count: 100 }, { item: PLAIN_FOOD, count: 8 }],
    phases: [
        interactUse(
            'cook-pie',
            '^Uncooked berry pie$',
            '^Range$',
            RANGE,
            v => v.inv('Uncooked berry pie') > 0,
            undefined,
            { expect: 'successfully|burn' },
        ),
        combine(
            'combine-berries',
            { use: '^Pie shell$', on: '^Redberries$' },
            v => v.inv('Pie shell') > 0 && v.inv('Redberries') > 0,
        ),
        combine(
            'combine-shell',
            { use: '^Pie dish$', on: '^Pastry dough$' },
            v => v.inv('Pie dish') > 0 && v.inv('Pastry dough') > 0,
        ),
        // The dough combine opens a menu (bread/pastry/pizza/pitta): pick pastry.
        ...['Jug of water', 'Bucket of water'].map((full, i, all) =>
            // One name each: the task refuses a pattern that fits two different items, and both can be left.
            combine(
                i ? 'make-dough-bucket' : 'make-dough',
                { use: '^Pot of flour$', on: `^${full}$`, choice: '^Pastry dough' },
                v =>
                    v.inv('Pot of flour') > 0 &&
                    v.inv('Pie dish') > 0 &&
                    v.inv(full) > 0 &&
                    all.slice(0, i).every(o => v.inv(o) === 0),
            ),
        ),
        phase(
            crafting,
            { product: 'pie dish', fire: true, area: WHEEL },
            {
                name: 'craft-dish',
                when: v =>
                    v.inv('Pie dish') === 0 &&
                    v.inv('Pie shell') === 0 &&
                    v.inv('Pastry dough') === 0 &&
                    v.inv('Uncooked berry pie') === 0 &&
                    v.inv('Iron bar') >= 2 &&
                    clay(v) > 0 &&
                    water(v) >= 2 &&
                    v.inv('Pot of flour') > 0 &&
                    v.inv('Redberries') > 0,
            },
        ),
        phase(
            bank,
            { area: WBANK, deposit: [{ item: 'Bronze bar' }] },
            { name: 'bank-bronze', when: v => v.inv('Bronze bar') > 0 },
        ),
        phase(
            smithing,
            { mode: 'smelt', bar: 'iron', area: FURN },
            {
                name: 'smelt-iron',
                when: v =>
                    L15(v) &&
                    v.inv('Iron ore') > 0 &&
                    clay(v) > 0 &&
                    water(v) >= 2 &&
                    v.inv('Pot of flour') > 0 &&
                    v.inv('Redberries') > 0,
            },
        ),
        // Rimmington and Port Sarim errands, once Smithing 15 is reached.
        ...ground.phases,
        buy(
            'shop-containers',
            'Shop keeper',
            { x: 2947, z: 3217 },
            v =>
                one(
                    ...['Bucket', 'Jug']
                        .filter(item => v.inv(new RegExp(`^${item}( of water)?$`, 'i')) === 0)
                        .slice(0, CONTAINERS - containers(v)),
                ),
            v => L15(v) && containers(v) < CONTAINERS,
            { obtains: ['Bucket', 'Jug'], ...ground.opts },
        ),
        // Next door, for Elemental Workshop (ew-prep), which came back here for them.
        buy(
            'shop-needle-thread',
            'Rommik',
            { x: 2946, z: 3205 },
            v => one(...sewing(v)),
            v =>
                L15(v) &&
                v.runs('shop-needle-thread') === 0 &&
                nearRommik(v) &&
                sewing(v).length > 0 &&
                v.free >= SEWING_ROOM,
            { onFail: 'continue', obtains: ['Needle', 'Thread'] },
        ),
        phase(
            fill,
            { container: 'Bucket', area: SINK },
            { name: 'fill-bucket', when: v => clay(v) > 0 && v.inv(/^bucket$/i) > 0 },
        ),
        phase(
            fill,
            { container: 'Jug', area: SINK },
            { name: 'fill-jug', when: v => clay(v) > 0 && v.inv(/^jug$/i) > 0 },
        ),
        phase(
            mining,
            { rock: 'clay', onFull: 'stop', area: MINE },
            {
                name: 'mine-clay',
                when: v => L15(v) && containers(v) >= CONTAINERS && clay(v) === 0 && !dished(v),
                until: v => clay(v) >= 1,
            },
        ),
        phase(
            mining,
            { rock: 'iron', onFull: 'stop', area: MINE },
            {
                name: 'mine-iron',
                when: v => L15(v) && clay(v) > 0 && v.inv('Iron ore') === 0 && v.inv('Iron bar') < 2,
                // The teleport runes and tools leave less than eight: the groceries keep their slots, and fewer ore
                // still make the two bars most times (a short batch is mined again).
                until: v => v.inv('Iron ore') >= 8 || (v.inv('Iron ore') >= 2 && v.free <= groceries(v).length),
            },
        ),
        shopping(
            v => ({ ...WYDIN, buy: one(...groceries(v).filter(item => item !== BERRIES || !berriesGrow(v))) }),
            {
                name: 'shop-flour',
                // the ore is smelted before the first of them is used up
                when: v => v.inv('Iron ore') > 0 && groceries(v).some(item => item !== BERRIES || !berriesGrow(v)),
                obtains: ['Pot of flour', BERRIES],
                elsewhere: (r, v) =>
                    v.count('no-berries') === 0 &&
                    lacksToWaitFor(r).length > 0 &&
                    lacksToWaitFor(r).every(l => l.item === BERRIES),
            },
            FURN,
        ),
        phase(
            pickup,
            {
                area: { x: 3272, z: 3370, radius: 8 },
                items: [{ item: BERRIES, count: 1, tiles: ITEM_SPAWNS[BERRIES] }],
                maxWaitTicks: 225,
                ignoreAttackers: true,
            },
            {
                name: 'pick-berries',
                when: v => v.inv('Iron ore') > 0 && berriesGrow(v),
                counts: r => (r.inventoryDelta[BERRIES] ? [] : ['no-berries']),
                onFail: 'continue',
            },
        ),
        // A travel outwalks what attacks on the way; the mining task fails the run on an attack. First stage only: the later
        // mines are a short walk from the furnace.
        walk(
            'to-mine',
            { x: MINE.x, z: MINE.z, level: 0 },
            v => !L15(v) && (v.inv('Tin ore') < ORES || v.inv('Copper ore') < ORES) && !atMine(v),
            { onFail: 'retry', maxFails: 3 },
            { tolerance: 8 },
        ),
        // Smithing 1 -> 15: ORES tin + ORES copper -> ORES bronze bars (Smithing 15 takes 16 bars).
        phase(
            smithing,
            { mode: 'smelt', bar: 'bronze', area: FURN },
            { name: 'smelt-bronze', when: v => !L15(v) && v.inv('Copper ore') > 0 && v.inv('Tin ore') > 0 },
        ),
        phase(
            mining,
            { rock: 'tin', onFull: 'stop', area: MINE },
            { name: 'mine-tin', when: v => !L15(v) && v.inv('Tin ore') < ORES, until: v => v.inv('Tin ore') >= ORES },
        ),
        phase(
            mining,
            { rock: 'copper', onFull: 'stop', area: MINE },
            {
                name: 'mine-copper',
                when: v => !L15(v) && v.inv('Copper ore') < ORES,
                until: v => v.inv('Copper ore') >= ORES,
            },
        ),
    ],
});
