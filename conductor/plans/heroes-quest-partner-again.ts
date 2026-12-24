// Heroes' Quest for the partner account once more, his own part of it done: for a main account that died with the
// candlestick in hand and waits in the Shrimp and Parrot for another (plans/heroes-quest.ts). The key from Grip, Grip
// shot again, two more candlesticks from the chest, and one of them handed over.
//
// Not a part of the partner's own plan: he cannot tell such a main account from one that is done.
import { definePlan } from '@conductor/lib/plan';
import partner from '@conductor/plans/heroes-quest-partner';

export default definePlan({
    ...partner,
    name: 'heroes-quest-partner-again',
    description:
        "Heroes' Quest for the partner account, done with his own part: another candlestick for a main account that lost its own in a death.",
    until: v => v.timesDone('give-candlestick') > 0,
});
