// ks-prep for the account of routes/skill-magic.ts, straight from Port Sarim jail: it never crosses White Wolf Mountain,
// which ks-prep's fish are for, and carries what the jail left of its runes and the Ardougne stall's cakes for the cave.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { PICKAXE } from '@conductor/lib/intents';
import ksPrep from '@conductor/plans/ks-prep';
import { STALL_FOOD } from '@conductor/plans/lib/named';
import { buy } from '@conductor/plans/lib/phases';
import items from '@conductor/tasks/items';

/** What ks-prep asks for in fish: with it 9 tin and 9 copper just fit. */
const CAVE_FOOD = 8;
const isFood = new RegExp(`^(${STALL_FOOD.join('|')})$`, 'i');
/** Past the shops, as the bucket and jug are used up in the end. */
const CLAYWARE = /^(clay|soft clay|unfired pie dish|pie dish|pie shell|uncooked berry pie|redberry pie)$/i;
/** The bronze is dropped, not banked, and nothing is sewn. */
const LEFT_OUT = new Set(['bank-bronze', 'shop-needle-thread']);
const LEFT_RUNES = ['Fire rune', 'Water rune', 'Air rune', 'Earth rune', 'Mind rune', 'Chaos rune', 'Death rune'];
/** The least filling first. */
const LEAST_FOOD = ['Slice of cake', 'Chocolate slice', 'Bread', '2/3 cake', 'Cake'];

const hammerNow = (v: PlanView) =>
    v.level('Smithing') >= 15 &&
    v.inv('Hammer') === 0 &&
    v.inv(/^(bucket|jug)( of water)?$/i) === 0 &&
    v.inv(CLAYWARE) === 0;

/** One slot each. */
function spare(v: PlanView): { item: string; count: number }[] {
    let over = v.inv(isFood) - CAVE_FOOD;
    const food = LEAST_FOOD.flatMap(item => {
        const count = Math.min(Math.max(0, over), v.inv(item));
        over -= count;
        return count > 0 ? [{ item: `^${item}$`, count }] : [];
    });
    return [...LEFT_RUNES.filter(r => v.inv(r) > 0).map(r => ({ item: `^${r}$`, count: 1 })), ...food];
}

export default definePlan({
    ...ksPrep,
    name: 'ks-prep-stall',
    description: "Knight's Sword prep from Port Sarim on stolen cakes: Smithing 15, 2 iron bars, Redberry pie",
    progress: v => `${v.level('Mining')}|${v.level('Smithing')}|${v.state.inventory.map(i => i.name)}`,
    kit: [{ item: PICKAXE }, { item: 'Coins', count: 100 }],
    phases: [
        phase(items, v => ({ drop: spare(v) }), {
            name: 'spare',
            when: v => v.level('Smithing') < 15 && spare(v).length > 0,
            obtains: [],
        }),
        // At the counter ks-prep buys its bucket and jug at: the tutorial gives no Hammer, and the platebodies need one.
        buy('shop-hammer', 'Shop keeper', { x: 2947, z: 3217 }, [{ item: 'Hammer', count: 1 }], v => hammerNow(v), {
            onFail: 'continue',
            maxFails: 1,
        }),
        phase(items, v => ({ drop: [{ item: '^Bronze bar$', count: v.inv('Bronze bar') }] }), {
            name: 'drop-bronze',
            when: v => v.inv('Bronze bar') > 0 && v.inv(/^(tin|copper) ore$/i) === 0,
            obtains: [],
        }),
        ...ksPrep.phases.filter(p => !LEFT_OUT.has(p.name ?? '')),
    ],
});
