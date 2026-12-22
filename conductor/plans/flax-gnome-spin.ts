// Crafting 10 -> 99 on Tree Gnome Stronghold flax: pick flax in the field below the stronghold -> spin it into
// bow strings at the wheel on the first floor (2475, 3398) -> bank the strings at the Stronghold south bank ->
// walk down from the upstairs bank to the field, looping. Run with `--until level:crafting:99`. From anywhere else it
// travels to the stronghold first (a wheel platform start leaves by the staircase in `descend`).
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { at, bankAt, stairs, walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import pick from '@conductor/tasks/pick';
import spinning from '@conductor/tasks/spinning';

const far = (v: PlanView) => !nearSpot(v, { x: 2465, z: 3410 }, 60);
const WHEEL = { x: 2475, z: 3398, level: 1 };

export default definePlan({
    name: 'flax-gnome-spin',
    method: 'flax-gnome-spin-bank',
    description: 'Gnome Stronghold flax -> bow string -> bank loop (Crafting 10 to 99)',
    phases: [
        walk('to-stronghold', { x: 2478, z: 3402 }, v => far(v), undefined, { tolerance: 6 }),
        phase(
            spinning,
            { material: 'flax', wheel: WHEEL },
            { name: 'spin-flax', when: v => v.inv('Flax') > 0 && v.full },
        ),
        bankAt(
            'bank-strings',
            place('bank:gnome-stronghold-bank').area(4),
            { keep: [] },
            v => v.inv('Bow string') > 0 && v.inv('Flax') === 0,
        ),
        stairs(
            'descend',
            '^Staircase$',
            '^Climb-down$',
            at(2475, 3401, 2, 1),
            // The wheel floor only: the bank is upstairs too, and from there the walk to the field takes its own stairs.
            v => v.state.player?.level === 1 && nearSpot(v, WHEEL, 10) && !v.full && v.inv('Flax') < 28,
        ),
        phase(pick, { loc: 'Flax', item: 'Flax', area: { x: 2478, z: 3402, radius: 20, level: 0 } }),
    ],
});
