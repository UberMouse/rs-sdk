// Bankless superheat loop at Port Khazard: mine 25 iron, superheat at the rocks, smith platebodies at the
// anvil (2651,3165) and drop them, walk back. No bank, no coal.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import mining from '@conductor/tasks/mining';
import smithing from '@conductor/tasks/smithing';
import spellItems from '@conductor/tasks/spell-items';

const anvil = { x: 2651, z: 3165, radius: 5 };
const mine = { x: 2630, z: 3143, radius: 10 };
const pick = 'Adamant pickaxe';
const far = (v: PlanView, c: { x: number; z: number }, r: number) => !nearSpot(v, c, r);

export default definePlan({
    name: 'khazard-superheat',
    method: 'iron-khazard-superheat-platebody-drop',
    description:
        'Mine iron at Port Khazard, superheat at the rocks, smith platebodies at the anvil and drop them; no bank',
    requires: { 'Magic 43+': v => v.level('Magic') >= 43 },
    phases: [
        phase(
            smithing,
            { mode: 'smith', bar: 'iron', product: 'platebody', onDone: 'drop', area: anvil },
            { name: 'smith', when: v => v.inv('Iron bar') >= 5 && v.inv('Hammer') > 0 && !far(v, anvil, 8) },
        ),
        walk('to-anvil', { x: 2651, z: 3164 }, v => v.inv('Iron bar') >= 5 && far(v, anvil, 8), undefined, {
            tolerance: 3,
        }),
        phase(
            spellItems,
            { spell: 'superheat', item: '^iron ore$' },
            { name: 'cast', when: v => v.inv('Iron ore') > 0 && v.inv('Nature rune') > 0 },
        ),
        walk(
            'to-mine',
            { x: 2630, z: 3142 },
            v => v.inv(pick) > 0 && v.inv('Iron ore') === 0 && far(v, mine, 10),
            undefined,
            { tolerance: 4 },
        ),
        phase(
            mining,
            { rock: 'iron', onFull: 'stop', area: mine },
            { name: 'mine', when: v => v.inv(pick) > 0 && v.inv('Iron ore') === 0 && !far(v, mine, 10) },
        ),
    ],
});
