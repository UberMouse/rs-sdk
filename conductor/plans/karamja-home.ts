// From Karamja (Crandor escape) back to Port Sarim by the Musa Point customs officer (30 coins).
import { definePlan } from '@conductor/lib/plan';
import { at, locOp, talkTo, tile } from '@conductor/plans/lib/phases';
import { px } from '@conductor/plans/lib/view';

export default definePlan({
    name: 'karamja-home',
    description: 'Musa Point customs ferry to Port Sarim',
    until: v => px(v) > 3000 && v.runs('cross') > 0,
    phases: [
        locOp('cross', '^Gangplank$', 'Cross', at(3031, 3217, 2, 1), v => px(v) > 3000, undefined, {
            tile: tile(3031, 3217, 1),
        }),
        talkTo(
            'ferry',
            { npc: '^Customs officer$', at: at(2954, 3147, 2) },
            v => v.inv('Coins') >= 30 && px(v) < 3000,
            undefined,
            { choices: ['Can I journey', 'Search away', '^Ok'], travels: true },
        ),
    ],
});
