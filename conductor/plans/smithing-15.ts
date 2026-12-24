// Smithing 15 and Mining past 31 straight from Port Sarim jail: the bronze of plans/ks-prep.ts, 18 bars of Rimmington tin and
// copper smelted at Falador, without its bank trips. What it needs is a pickaxe and an empty pack.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { PICKAXE } from '@conductor/lib/intents';
import ksPrep from '@conductor/plans/ks-prep';
import { xpOf } from '@conductor/plans/lib/ironman';
import { STALL_FOOD, TUTORIAL_GIFTS } from '@conductor/plans/lib/named';
import { buy } from '@conductor/plans/lib/phases';
import items from '@conductor/tasks/items';

const STRETCH = new Set(['to-mine', 'smelt-bronze', 'mine-tin', 'mine-copper']);
/** Slots for a round of ore, nine of each. */
const ROOM = 18;
/** What the jail and the ships leave, food included: nothing on this stretch bites. */
const SPARE = [
    'Fire rune',
    'Water rune',
    'Air rune',
    'Earth rune',
    'Mind rune',
    'Chaos rune',
    'Death rune',
    ...STALL_FOOD,
    ...TUTORIAL_GIFTS,
];
const HAMMER = 'Hammer';
const trained = (v: PlanView) => v.level('Smithing') >= 15 && v.level('Mining') >= 31;
const ores = (v: PlanView) => v.inv('Tin ore') + v.inv('Copper ore');
const spare = (v: PlanView) => SPARE.filter(item => v.inv(item) > 0);

/** A drop counts slots: a stack of runes is one. */
const slots = (v: PlanView, item: string) => v.state.inventory.filter(i => i.name === item).length;

export default definePlan({
    ...ksPrep,
    name: 'smithing-15',
    description: 'Smithing 15 and Mining 31: Rimmington tin and copper smelted at Falador',
    until: v => trained(v) && v.inv('Bronze bar') === 0 && v.inv(HAMMER) > 0,
    progress: v => `${xpOf(v, 'Mining')}|${xpOf(v, 'Smithing')}|${v.free}`,
    kit: [{ item: PICKAXE }, { item: 'Coins', count: 10 }],
    phases: [
        phase(items, v => ({ drop: spare(v).map(item => ({ item: `^${item}$`, count: slots(v, item) })) }), {
            name: 'spare',
            when: v => !trained(v) && v.free + ores(v) < ROOM && spare(v).length > 0,
            obtains: [],
        }),
        phase(items, v => ({ drop: [{ item: '^Bronze bar$', count: v.inv('Bronze bar') }] }), {
            name: 'drop-bronze',
            // tin with no copper left is for the next round
            when: v => v.inv('Bronze bar') > 0 && (v.inv('Tin ore') === 0 || v.inv('Copper ore') === 0),
            obtains: [],
        }),
        // For the anvil at Yanille: at the Guild before it the runes take every coin.
        buy('hammer', 'Shop keeper', { x: 2947, z: 3217 }, [{ item: HAMMER, count: 1 }], v => v.inv(HAMMER) === 0, {
            obtains: [HAMMER],
        }),
        ...ksPrep.phases.filter(p => STRETCH.has(p.name)),
    ],
});
