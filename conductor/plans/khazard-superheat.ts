// Bankless superheat loop at Port Khazard: mine 25 iron, superheat at the rocks, smith platebodies at the
// anvil (2651,3165) and drop them, walk back. No bank, no coal.
import { definePlan } from '@conductor/lib/plan';
import { castIron, forge, magic43 } from '@conductor/plans/lib/superheat';
import { mineIron } from '@conductor/plans/superheat-mine';

export default definePlan({
    name: 'khazard-superheat',
    method: 'iron-khazard-superheat-platebody-drop',
    description:
        'Mine iron at Port Khazard, superheat at the rocks, smith platebodies at the anvil and drop them; no bank',
    requires: magic43,
    phases: [
        ...forge({ x: 2651, z: 3165, radius: 5 }, { x: 2651, z: 3164 }, { onDone: 'drop' }),
        castIron,
        ...mineIron({ x: 2630, z: 3143, radius: 10 }, { x: 2630, z: 3142 }, 10),
    ],
});
