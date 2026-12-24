// The Buckets entrana-glass takes: bought at Arhein's in Catherby (10 in stock) and banked. The fresh Iron Man buys them
// while it fishes at Catherby; an account that has not fetches them here, as entrana-glass's errand. A spare Tinderbox comes
// along: mortton-temple drops the one it takes, and Eadgar's Ruse would walk to Lumbridge for another (about 500 ticks).
// Asked once, taking what there is: the quests do with the tutorial's one of each.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, upTo } from '@conductor/plans/lib/phases';
import { BUCKET_STOCK, bucketsOwned, owned } from '@conductor/plans/lib/ironman';
import shop from '@conductor/tasks/shop';

const ARHEIN = { x: 2803, z: 3430 };
/** One more than the 8 a seaweed lap takes, for one the quests keep, as far as Arhein's stock goes. */
const BUY_TO = 10;
const bankArea = place('bank:catherby-bank').area(3);
const short = (v: PlanView) => bucketsOwned(v) < BUCKET_STOCK;
const asked = (v: PlanView) => v.timesDone('buy') > 0;

export default definePlan({
    name: 'entrana-buckets',
    description: `${BUCKET_STOCK} Buckets for entrana-glass, bought at Arhein's in Catherby and banked`,
    until: v => v.bank('Coins') !== undefined && (!short(v) || asked(v)) && v.inv('Bucket') === 0,
    progress: v => `${v.inv('Bucket')}|${v.bank('Bucket')}`,
    phases: [
        bankAt(
            'bank',
            bankArea,
            { keep: ['Coins'], take: [upTo('Coins', 100)] },
            // Buckets do not stack
            v =>
                v.bank('Coins') === undefined ||
                (short(v) && !asked(v) && (v.inv('Coins') < 30 || v.free <= BUY_TO - bucketsOwned(v))),
        ),
        phase(
            shop,
            (v: PlanView) => ({
                npc: 'Arhein',
                at: ARHEIN,
                buy: [
                    { item: 'Bucket', count: BUY_TO - bucketsOwned(v), minCount: 0 },
                    ...(owned(v, 'Tinderbox') < 2 ? [{ item: 'Tinderbox', count: 1, minCount: 0 }] : []),
                ],
            }),
            {
                name: 'buy',
                when: v => v.bank('Coins') !== undefined && short(v) && !asked(v),
                onFail: 'retry',
                maxFails: 4,
            },
        ),
        bankAt('stash', bankArea, { keep: ['Coins'] }, v => (!short(v) || asked(v)) && v.inv('Bucket') > 0),
    ],
});
