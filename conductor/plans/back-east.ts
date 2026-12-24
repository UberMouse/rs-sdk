// From Yanille to Port Sarim for the Knight's Sword: two iron bars from the loop's bank, two pie shells made between Frenita's
// shop and the sink behind it, food from the Ardougne baker's stall for the ice cave, and the two ships.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { GOOD_PICK } from '@conductor/plans/buy-pickaxe';
import { STALL_FOOD } from '@conductor/plans/lib/named';
import { buy, combine, flee, upTo } from '@conductor/plans/lib/phases';
import { FARES, inArdougne, inEast, onIsland } from '@conductor/plans/lib/sail';
import { sailEast } from '@conductor/plans/lib/sail-east';
import { atStall, EAST_OF_STALL, stallFood } from '@conductor/plans/lib/stall-food';
import bank from '@conductor/tasks/bank';
import fill from '@conductor/tasks/fill';

/** A burnt pie takes its shell with it. */
export const PIES = 2;
/** Both ways by ship, the shops here and at Port Sarim. */
const PURSE = 2 * FARES + 400;
const CAVE_FOOD = 5;
const FRENITA = { x: 2566, z: 3098 };
const SINK = { ...place('water-source:yanille', { near: { x: 2566, z: 3093 } }).area(3), level: 0 };
const YANILLE_BANK = { ...place('bank:yanille-bank').area(3), level: 0 };
const isFood = new RegExp(`^(${STALL_FOOD.join('|')})$`, 'i');

const food = (v: PlanView) => v.inv(isFood);
const shells = (v: PlanView) => v.inv('Pie shell');
/** South of Port Khazard: a restart further on never comes back for a shell. */
const inYanille = (v: PlanView) => v.z < 3130 && v.x < 2680;
const baking = (v: PlanView) => inYanille(v) && shells(v) < PIES;
const packed = (v: PlanView) => v.runs('pack') > 0 || shells(v) + v.inv('Pie dish') > 0;
const dough = (v: PlanView) => v.inv('Pastry dough');
/** Of each, what the shells still to make want. */
const groceries = (v: PlanView) => {
    const left = PIES - shells(v);
    const want = { 'Pie dish': left, 'Pot of flour': left - dough(v), Jug: 1 - v.inv('Jug of water') };
    return Object.entries(want).flatMap(([item, n]) => (n > v.inv(item) ? [{ item, count: n - v.inv(item) }] : []));
};
const ashore = (v: PlanView) => inArdougne(v) && v.floor === 0 && !inYanille(v);

export default definePlan({
    name: 'back-east',
    description:
        "From Yanille to Port Sarim with two iron bars, two pie shells and stolen food, for the Knight's Sword",
    until: v => inEast(v) && v.floor === 0,
    progress: v => `${Math.round(v.x / 20)}|${Math.round(v.z / 20)}|${v.state.inventory.map(i => i.name)}`,
    phases: [
        phase(
            bank,
            {
                area: YANILLE_BANK,
                depositAllExcept: [GOOD_PICK],
                withdraw: [GOOD_PICK, upTo('Coins', PURSE), upTo('Iron bar', 2)],
            },
            { name: 'pack', when: v => baking(v) && !packed(v), obtains: ['Coins', 'Iron bar'] },
        ),
        combine(
            'shell',
            { use: '^Pie dish$', on: '^Pastry dough$' },
            v => baking(v) && v.inv('Pie dish') > 0 && dough(v) > 0,
        ),
        combine(
            'dough',
            { use: '^Pot of flour$', on: '^Jug of water$', choice: '^Pastry dough' },
            v => baking(v) && v.inv('Pot of flour') > 0 && v.inv('Jug of water') > 0,
        ),
        buy('shop-frenita', 'Frenita', FRENITA, groceries, v => baking(v) && groceries(v).length > 0, {
            obtains: ['Pie dish', 'Pot of flour', 'Jug'],
        }),
        phase(
            fill,
            { container: 'Jug', area: SINK },
            { name: 'fill-jug', when: v => baking(v) && v.inv(/^jug$/i) > 0 },
        ),
        ...sailEast(v => !inYanille(v) && (food(v) >= CAVE_FOOD || onIsland(v) || v.floor === 1)),
        flee(
            'to-market',
            { x: EAST_OF_STALL.x, z: EAST_OF_STALL.z, level: 0 },
            v => (inYanille(v) || ashore(v)) && food(v) < CAVE_FOOD && !atStall(v),
            { onFail: 'retry', maxFails: 3 },
            { tolerance: 1 },
        ),
        ...stallFood(v => ashore(v) && food(v) < CAVE_FOOD),
    ],
});
