// Mining to 99 on the SE Varrock iron (dropped as mined), adamant pickaxe from the Falador West bank.
import type { Intent } from '@conductor/lib/intents';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt } from '@conductor/plans/lib/phases';
import mining from '@conductor/tasks/mining';

const PICK: Intent = { best: 'pickaxe', where: { tier: { min: 31 } } };
const hasPick = (v: PlanView) => v.held(PICK) > 0;

export default definePlan({
    name: 'iron-varrock-99',
    description: 'Rune or adamant pickaxe from the Falador West bank, SE Varrock iron (dropped) to Mining 99',
    method: 'iron-se-varrock-drop',
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    bankNeeds: [{ item: PICK, label: 'rune or adamant pickaxe' }],
    until: v => v.level('Mining') >= 99,
    phases: [
        phase(
            mining,
            { rock: 'iron', onFull: 'drop', area: { x: 3286, z: 3369, radius: 4 } },
            {
                name: 'iron',
                when: v => hasPick(v),
                until: v => v.level('Mining') >= 99,
            },
        ),
        bankAt(
            'get-pickaxe',
            { x: 2947, z: 3367, radius: 6 },
            { keep: ['Dusty key', 'Coins'], take: [PICK] },
            v => !hasPick(v),
        ),
    ],
});
