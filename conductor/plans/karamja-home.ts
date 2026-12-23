// From Karamja (Crandor escape) back to Port Sarim by the Musa Point customs officer (30 coins).
import { definePlan } from '@conductor/lib/plan';
import { fareHome } from '@conductor/plans/lib/karamja';
import { px } from '@conductor/plans/lib/view';

export default definePlan({
    name: 'karamja-home',
    description: 'Musa Point customs ferry to Port Sarim, the fare from the Man beside it when it is short',
    until: v => px(v) > 3000 && v.runs('cross') > 0,
    phases: fareHome(() => true),
});
