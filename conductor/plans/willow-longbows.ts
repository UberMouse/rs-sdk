// Seers' willow-longbow loop: chop the willows NW of the bank (2704-2719, 3505-3513) until 13 logs are held -> cut them all into
// Willow longbows (u) (Make-10 batches) -> string them with the 13 banked Bow strings on the run to the bank (the bank
// phase's `carry`, no ticks of its own) -> bank the longbows -> withdraw 13 strings -> repeat. 27 slots: Knife + 13 strings + 13 logs; the axe is
// wielded. Needs Fletching 40, Woodcutting 30+ and a stock of Bow strings in the Seers bank (the
// flax-spin plan makes them). A strung and an unstrung bow share a name, so unstrung ones are counted by id.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt } from '@conductor/plans/lib/phases';
import { idCount } from '@conductor/plans/lib/view';
import fletching, { stringing } from '@conductor/tasks/fletching';
import woodcutting from '@conductor/tasks/woodcutting';

const WILLOW_LONGBOW_UNSTRUNG = 58;
const PAIRS = 13;
const unstrung = (v: PlanView) => idCount(v, WILLOW_LONGBOW_UNSTRUNG);

export default definePlan({
    name: 'willow-longbows',
    method: 'willow-seers-longbow-bank',
    description: 'Seers willows -> Willow longbow (u) -> string -> Seers bank, 13 per trip',
    requires: { 'fletching 40+': v => v.level('fletching') >= 40 },
    phases: [
        phase(
            fletching,
            { product: 'long bow', logs: 'Willow logs', batch: 10 },
            {
                name: 'cut',
                when: v => v.inv('Willow logs') > 0 && v.inv('Bow string') > 0,
            },
        ),
        bankAt(
            'bank-and-fetch',
            { x: 2726, z: 3495, radius: 3, level: 0 },
            { keep: ['Knife'], take: [{ item: 'Bow string', count: PAIRS }] },
            v => v.inv('Willow logs') === 0 && (unstrung(v) > 0 || v.inv('Bow string') < PAIRS),
            { carry: stringing('long bow', 'Willow logs') },
        ),
        phase(
            woodcutting,
            { tree: 'willow', onFull: 'stop', area: { x: 2711, z: 3509, radius: 9, level: 0 } },
            { name: 'chop', until: v => v.inv('Willow logs') >= PAIRS },
        ),
    ],
});
