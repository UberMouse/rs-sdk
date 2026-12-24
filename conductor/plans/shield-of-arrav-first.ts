// Shield of Arrav for the main account up to the first deal: the weapon store's key and the Phoenix half are the partner's
// (plans/shield-of-arrav-partner.ts), who then has some 500 ticks of his own to go, most of them a watch over the crossbows.
// The main account goes on with its route; plans/shield-of-arrav.ts ends the quest, any time later.
//
// It is over with the hand-over's own end, never by the pack: what is on offer has left the pack while the trade can still
// be broken off. Begun again with neither held it ends too: given away or lost in a death look the same. The other plan
// sorts that out, by waiting before the king first and fetching both again when nobody comes.
import { definePlan, phase } from '@conductor/lib/plan';
import { ID } from '@conductor/plans/lib/arrav';
import arrav, { dealt } from '@conductor/plans/shield-of-arrav';
import wait from '@conductor/tasks/wait';

const GIVEN = 'given-before';

export default definePlan({
    ...arrav,
    name: 'shield-of-arrav-first',
    description:
        'Shield of Arrav in the Phoenix Gang up to the first deal: the weapon store key and the Phoenix half to the partner account. shield-of-arrav ends the quest later.',
    until: v => v.questDone(ID) || v.timesDone('hand-half') > 0 || v.timesDone(GIVEN) > 0,
    phases: [phase(wait, { ticks: 1 }, { name: GIVEN, when: dealt, onFail: 'retry', maxFails: 3 }), ...arrav.phases],
});
