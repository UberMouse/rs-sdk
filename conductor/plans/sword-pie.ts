// The Redberry pie of the Knight's Sword from pie shells (plans/back-east.ts): sardines and the one Redberry of a shelf at
// Port Sarim, then a Falador range on the way to the Squire. At Cooking 10, the least it takes, a pie burns every other time;
// a dozen sardines on the same range first make that one in five.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { exact, PICKAXE } from '@conductor/lib/intents';
import { xpOf } from '@conductor/plans/lib/ironman';
import { REDBERRY_PIE } from '@conductor/plans/lib/named';
import { buy, combine, interactUse } from '@conductor/plans/lib/phases';
import { ASKS_AGAIN, refill, visits } from '@conductor/plans/lib/refill';
import cooking from '@conductor/tasks/cooking';
import items from '@conductor/tasks/items';
import mining from '@conductor/tasks/mining';
import smithing from '@conductor/tasks/smithing';

const RANGE = { x: 3039, z: 3366 };
const FURNACE = { x: 2975, z: 3368, radius: 5 };
const MINE = { x: 2980, z: 3240, radius: 14 };
const GERRANT = { x: 3013, z: 3225 };
const WYDIN = { x: 3014, z: 3204 };
const COOKING = 30;
/** Fourteen cooked make Cooking 30, and some burn at first. */
const SARDINES = 18;
/** Half of the ore smelts. */
const IRON = 6;

/** Left over from the dough, a slot each. */
const CROCKERY = ['Pot', 'Jug'];
const crockery = (v: PlanView) => CROCKERY.filter(item => v.inv(item) > 0);

const raw = (v: PlanView) => v.inv('Raw sardine');
const uncooked = (v: PlanView) => v.inv('Uncooked berry pie');
/** Under it the berries do not go into the shell either. */
const pastry = (v: PlanView) => v.level('Cooking') >= 10;
const cooks = (v: PlanView) => v.level('Cooking') >= COOKING || (pastry(v) && raw(v) === 0);
/** The berry is in hand, or already in the shell. */
const berried = (v: PlanView) => v.inv('Redberries') + uncooked(v) > 0;
const pie = (v: PlanView) => v.inv(REDBERRY_PIE) > 0;
/** With every shell burnt nothing else is worth doing here. */
const crusted = (v: PlanView) => pie(v) || uncooked(v) + v.inv('Pie shell') > 0;
const barred = (v: PlanView) => v.inv('Iron bar') >= 2;

/** No bars were brought: the ore for them takes the pack's room. */
const oreDue = (v: PlanView) => crusted(v) && !barred(v) && v.inv('Iron ore') === 0;
const sardinesDue = (v: PlanView) => crusted(v) && !pastry(v) && raw(v) === 0;
const berryDue = (v: PlanView) => !pie(v) && !berried(v) && v.inv('Pie shell') > 0;
/** Beside the sardines: a slot for the Redberries, and the ore's. */
const kept = (v: PlanView) => (berryDue(v) ? 1 : 0) + (oreDue(v) ? IRON : 0);
/** Slots the next errand wants. */
const wants = (v: PlanView) => (sardinesDue(v) ? SARDINES + kept(v) : berryDue(v) ? 1 : oreDue(v) ? IRON : 0);
/** What the ice cave takes; the rest makes way. */
const CAVE_FOOD = 5;
/** Two cooked are Cooking 10: with these left the pack does not go back to Gerrant. */
const LEAST_SARDINES = 5;
/** The stall's, a whole cake last. */
const BY_HEALING = exact(
    ['Slice of cake', 'Chocolate slice', 'Bread', '2/3 cake', 'Cake'],
    'what the stall gives, by what a slot of it heals',
);
/** What makes way, the least use first: stolen food over the cave's, then sardines. */
const ballast = (v: PlanView) => {
    let over = Math.max(0, wants(v) - v.free);
    const some = (item: string, most: number) => {
        const count = Math.max(0, Math.min(over, v.inv(item), most));
        over -= count;
        return { item: `^${item}$`, count };
    };
    let spare = BY_HEALING.reduce((n, item) => n + v.inv(item), 0) - CAVE_FOOD;
    const drop = BY_HEALING.map(item => {
        const d = some(item, spare);
        spare -= d.count;
        return d;
    });
    return [...drop, some('Raw sardine', raw(v) - LEAST_SARDINES)].filter(d => d.count > 0);
};

export default definePlan({
    name: 'sword-pie',
    description: "The Knight's Sword's Redberry pie from pie shells, and two iron bars if none were brought",
    until: v => pie(v) && barred(v),
    progress: v =>
        `${xpOf(v, 'Cooking')}|${xpOf(v, 'Mining')}|${v.state.inventory.map(i => i.name)}|${visits(v, 'shop-berries')}`,
    // Every shell burnt: the dishes are a ship away (plans/shell-trip.ts).
    deadEnds: { 'no-shell': v => !crusted(v) },
    kit: [{ item: PICKAXE }, { item: 'Coins', count: 200 }],
    phases: [
        phase(items, v => ({ drop: crockery(v).map(item => ({ item: `^${item}$`, count: v.inv(item) })) }), {
            name: 'spare',
            when: v => crockery(v).length > 0,
            obtains: [],
        }),
        phase(items, v => ({ drop: ballast(v) }), {
            name: 'room',
            when: v => ballast(v).length > 0,
            obtains: [],
        }),
        // Only where the loop left none in the bank, as with a bare Nature shelf.
        phase(
            smithing,
            { mode: 'smelt', bar: 'iron', area: FURNACE },
            { name: 'smelt-iron', when: v => crusted(v) && !barred(v) && v.inv('Iron ore') > 0 && berried(v) },
        ),
        combine(
            'berries',
            { use: '^Pie shell$', on: '^Redberries$' },
            v => cooks(v) && v.inv('Pie shell') > 0 && v.inv('Redberries') > 0,
        ),
        buy(
            'shop-sardines',
            'Gerrant',
            GERRANT,
            v => [{ item: 'Raw sardine', count: Math.max(1, Math.min(SARDINES, v.free - kept(v))) }],
            sardinesDue,
            { obtains: ['Raw sardine'] },
        ),
        refill('shop-berries'),
        buy('shop-berries', 'Wydin', WYDIN, [{ item: 'Redberries', count: 1 }], berryDue, {
            ...ASKS_AGAIN,
            obtains: ['Redberries'],
        }),
        phase(
            mining,
            { rock: 'iron', onFull: 'stop', area: MINE },
            {
                name: 'mine-iron',
                when: oreDue,
                until: v => v.inv('Iron ore') >= IRON,
            },
        ),
        phase(
            cooking,
            { food: 'Raw sardine', area: { ...RANGE, radius: 6 }, dropBurnt: true },
            { name: 'cook-sardines', when: v => berried(v) && raw(v) > 0 && !cooks(v) },
        ),
        interactUse(
            'cook-pie',
            '^Uncooked berry pie$',
            '^Range$',
            { ...RANGE, tolerance: 3 },
            v => uncooked(v) > 0,
            undefined,
            { expect: 'successfully|burn' },
        ),
    ],
});
