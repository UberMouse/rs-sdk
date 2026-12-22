// Woodcutting 97 -> 99: Draynor north oaks, logs dropped (adamant axe held).
import { definePlan, phase } from '@conductor/lib/plan';
import { bankAt, one } from '@conductor/plans/lib/phases';
import woodcutting from '@conductor/tasks/woodcutting';

const OUTSIDE_CLUSTER = {
    site: 'tree:misthalin:1',
    reason: 'the measured cluster is tree:draynor-village:1; these belong to the wood north of it',
};

export default definePlan({
    name: 'wc-oaks-99',
    description: 'Draynor oaks (logs dropped) to WC 99',
    method: 'oak-draynor-drop',
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    bankNeeds: [{ item: 'Adamant axe' }],
    until: v => v.level('Woodcutting') >= 99,
    phases: [
        phase(
            woodcutting,
            { tree: 'oak', onFull: 'drop', area: { x: 3095, z: 3283, radius: 16 } },
            {
                name: 'oaks',
                when: v => v.inv('Adamant axe') > 0,
                until: v => v.level('Woodcutting') >= 99,
                leftOut: [OUTSIDE_CLUSTER],
            },
        ),
        bankAt(
            'get-axe',
            { x: 2947, z: 3367, radius: 6 },
            { keep: ['Dusty key', 'Coins', 'Adamant pickaxe'], take: one('Adamant axe') },
            v => v.inv('Adamant axe') === 0,
        ),
    ],
});
