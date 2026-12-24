// Heroes' Quest for the partner account once more, the chest looted before: for a main account that died with the
// candlestick in hand and waits in the Shrimp and Parrot for another (plans/heroes-quest.ts). One he still holds is handed
// over at once; else the key from Grip, Grip shot again, and two more candlesticks from the chest.
//
// Not a part of the partner's own plan: he cannot tell such a main account from one that is done. An armband he has not
// got yet his own plan fetches afterwards.
import { partnerPlan } from '@conductor/plans/heroes-quest-partner';

export default partnerPlan(true, {
    name: 'heroes-quest-partner-again',
    description:
        "Heroes' Quest for the partner account, the chest looted before: another candlestick for a main account that lost its own in a death.",
    until: v => v.timesDone('give-candlestick') > 0,
});
