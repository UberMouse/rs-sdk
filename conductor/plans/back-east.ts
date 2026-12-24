// From Yanille to Port Sarim for the Knight's Sword: two iron bars from the loop's bank, pie shells made between Frenita's
// shop and the sink behind it, food from the Ardougne baker's stall for the ice cave, and the two ships.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { GOOD_PICK } from '@conductor/plans/buy-pickaxe';
import { STALL_FOOD } from '@conductor/plans/lib/named';
import { buy, combine, F, flee, upTo } from '@conductor/plans/lib/phases';
import { ASKS_AGAIN, refill, visits } from '@conductor/plans/lib/refill';
import { inArdougne, inEast, inYanilleLand, onIsland, TRIP_PURSE } from '@conductor/plans/lib/sail';
import { sailEast } from '@conductor/plans/lib/sail-east';
import { atStall, EAST_OF_STALL, stallFood } from '@conductor/plans/lib/stall-food';
import bank from '@conductor/tasks/bank';
import fill from '@conductor/tasks/fill';

/** A burnt pie takes its shell with it, one in five: of three all burn once in a hundred, and one costs a trip to the sink. */
export const PIES = 3;
const CAVE_FOOD = 5;
/** The groceries, the ships and the berries. */
const SHOP_COINS = 200;
export const FRENITA = { x: 2566, z: 3098 };
const SINK = { ...place('water-source:yanille', { near: { x: 2566, z: 3093 } }).area(3), level: 0 };
const YANILLE_BANK = { ...place('bank:yanille-bank').area(3), level: 0 };
const isFood = new RegExp(`^(${STALL_FOOD.join('|')})$`, 'i');

const food = (v: PlanView) => v.inv(isFood);
export const shells = (v: PlanView) => v.inv('Pie shell');
/** Not past it: a restart at Ardougne does not come back for a shell. */
const baking = (v: PlanView) => inYanilleLand(v) && shells(v) < PIES;
const packed = (v: PlanView) =>
    v.runs('pack') > 0 ||
    shells(v) + v.inv('Pie dish') > 0 ||
    // back from Port Sarim for more shells
    (v.inv('Iron bar') >= 2 && v.coins >= SHOP_COINS && v.inv(GOOD_PICK) > 0);
const dough = (v: PlanView) => v.inv('Pastry dough');
/** Of each, what the shells still to make want. */
const groceries = (v: PlanView) => {
    const left = PIES - shells(v);
    const want = { 'Pie dish': left, 'Pot of flour': left - dough(v), Jug: 1 - v.inv('Jug of water') };
    return Object.entries(want).flatMap(([item, n]) => (n > v.inv(item) ? [{ item, count: n - v.inv(item) }] : []));
};
export const ashore = (v: PlanView) => inArdougne(v) && v.floor === 0;

export default definePlan({
    name: 'back-east',
    description: "From Yanille to Port Sarim with two iron bars, pie shells and stolen food, for the Knight's Sword",
    until: v => inEast(v) && v.floor === 0,
    progress: v =>
        `${Math.round(v.x / 20)}|${Math.round(v.z / 20)}|${v.state.inventory.map(i => i.name)}|${visits(v, 'shop-frenita')}`,
    phases: [
        phase(
            bank,
            {
                area: YANILLE_BANK,
                depositAllExcept: [GOOD_PICK],
                withdraw: [GOOD_PICK, upTo('Coins', TRIP_PURSE), upTo('Iron bar', 2)],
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
        refill('shop-frenita'),
        buy('shop-frenita', 'Frenita', FRENITA, groceries, v => baking(v) && groceries(v).length > 0, {
            ...ASKS_AGAIN,
            obtains: ['Pie dish', 'Pot of flour', 'Jug'],
        }),
        phase(
            fill,
            { container: 'Jug', area: SINK },
            { name: 'fill-jug', when: v => baking(v) && v.inv(/^jug$/i) > 0 },
        ),
        ...sailEast(v => !inYanilleLand(v) && (food(v) >= CAVE_FOOD || onIsland(v) || v.floor === 1)),
        flee(
            'to-market',
            { x: EAST_OF_STALL.x, z: EAST_OF_STALL.z, level: 0 },
            v => (inYanilleLand(v) || ashore(v)) && food(v) < CAVE_FOOD && !atStall(v),
            { onFail: 'retry', maxFails: 3 },
            { tolerance: 1 },
        ),
        // with its food from the trip before
        flee('to-harbour', { x: 2679, z: 3275, level: 0 }, inYanilleLand, F(3), { tolerance: 3 }),
        ...stallFood(v => ashore(v) && food(v) < CAVE_FOOD),
    ],
});
