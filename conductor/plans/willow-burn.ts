// Fetch an axe + tinderbox at Draynor bank, chop the Draynor willows until full, burn the logs
// on open ground by the bank/trees, repeat. Dark wizards there hunt combat <= 40.
import { bankAt, upTo } from '@conductor/plans/lib/phases';
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import firemaking from '@conductor/tasks/firemaking';
import woodcutting from '@conductor/tasks/woodcutting';

const hasAxe = (v: { inv(i: RegExp): number }) => v.inv(/^(?!broken ).* axe$/i) > 0;

export default definePlan({
    name: 'willow-burn',
    method: 'willow-draynor-burn',
    description: 'Draynor willows: chop until full, line-burn the willow logs, repeat.',
    // the fetch phase withdraws these from the Draynor bank (the trout it also takes is optional food)
    bankNeeds: [{ item: /^(Adamant|Mithril|Black|Steel) axe$/i, label: 'axe' }, { item: 'Tinderbox' }],
    requires: { 'combat level 45+': v => (v.state.player?.combatLevel ?? 0) >= 45 },
    phases: [
        phase(
            firemaking,
            { logs: 'Willow logs', area: { x: 3088, z: 3247, radius: 6 } },
            { when: v => v.full && v.inv('Willow logs') > 0 && v.inv('Tinderbox') > 0 },
        ),
        bankAt(
            'fetch',
            place('bank:draynor-bank').area(3),
            {
                keep: ['Coins', 'Steel axe', 'Tinderbox'],
                take: [
                    upTo('Adamant axe', 1),
                    upTo('Mithril axe', 1),
                    upTo('Black axe', 1),
                    upTo('Steel axe', 1),
                    upTo('Trout', 3),
                    upTo('Tinderbox', 1),
                ],
            },
            v => !hasAxe(v) || v.inv('Tinderbox') === 0 || v.inv('Trout') > 3,
        ),
        phase(
            woodcutting,
            { tree: 'willow', onFull: 'stop', area: { x: 3087, z: 3235, radius: 9 } },
            {
                when: v => hasAxe(v) && v.inv('Tinderbox') > 0,
            },
        ),
    ],
});
