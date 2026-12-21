// Seers' Village bow strings: pick flax in the field (2732-2755, 3433-3456) until the inventory is full ->
// climb to the spinning wheel (2711,3471) on the first floor of the house and spin it all -> bank the
// strings at the Seers bank (2726,3495) -> repeat. The first bank trip also banks the coins, so a full
// trip is 28 flax. Needs Crafting 10 and a members world. From anywhere else it travels to the field first.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt, walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import pick from '@conductor/tasks/pick';
import spinning from '@conductor/tasks/spinning';

const BOW_STRING = 'Bow string';
const FLAX = 'Flax';
const far = (v: PlanView) => !nearSpot(v, { x: 2740, z: 3470 }, 80);

export default definePlan({
    name: 'flax-spin',
    method: 'flax-seers-spin-bank',
    description: "Seers' flax field -> spinning wheel -> Seers bank bow string loop",
    phases: [
        walk('to-seers', { x: 2743, z: 3445 }, v => far(v), undefined, { tolerance: 6 }),
        phase(
            spinning,
            { material: 'flax', wheel: { x: 2711, z: 3471, level: 1 } },
            { when: v => v.inv(FLAX) > 0 && v.full },
        ),
        bankAt(
            'bank-strings',
            { x: 2727, z: 3494, radius: 3, level: 0 },
            { keep: [] },
            v => v.inv(BOW_STRING) > 0 && v.inv(FLAX) === 0,
        ),
        phase(pick, {
            loc: 'Flax',
            item: 'Flax',
            area: { x: 2743, z: 3445, radius: 10 },
        }),
    ],
});
