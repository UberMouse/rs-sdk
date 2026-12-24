// Smithing 15 and Mining past 31 straight from Port Sarim jail: the bronze of plans/ks-prep.ts, 18 bars of Rimmington tin and
// copper smelted at Falador, without its bank trips. What it needs is a pickaxe and an empty pack.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { PICKAXE } from '@conductor/lib/intents';
import ksPrep from '@conductor/plans/ks-prep';
import { xpOf } from '@conductor/plans/lib/ironman';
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
    'Slice of cake',
    'Chocolate slice',
    'Bread',
    '2/3 cake',
    'Cake',
];
const trained = (v: PlanView) => v.level('Smithing') >= 15 && v.level('Mining') >= 31;
const ores = (v: PlanView) => v.inv('Tin ore') + v.inv('Copper ore');
const spare = (v: PlanView) => SPARE.filter(item => v.inv(item) > 0);

export default definePlan({
    ...ksPrep,
    name: 'smithing-15',
    description: 'Smithing 15 and Mining 31: Rimmington tin and copper smelted at Falador',
    until: v => trained(v) && v.inv('Bronze bar') === 0,
    progress: v => `${xpOf(v, 'Mining')}|${xpOf(v, 'Smithing')}|${v.free}`,
    kit: [{ item: PICKAXE }],
    phases: [
        phase(items, v => ({ drop: spare(v).map(item => ({ item: `^${item}$`, count: v.inv(item) })) }), {
            name: 'spare',
            when: v => !trained(v) && ores(v) === 0 && v.free < ROOM && spare(v).length > 0,
            obtains: [],
        }),
        phase(items, v => ({ drop: [{ item: '^Bronze bar$', count: v.inv('Bronze bar') }] }), {
            name: 'drop-bronze',
            when: v => v.inv('Bronze bar') > 0 && ores(v) === 0,
            obtains: [],
        }),
        ...ksPrep.phases.filter(p => STRETCH.has(p.name)),
    ],
});
