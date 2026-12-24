// A Bucket or a Tinderbox when every shop asked was out of it: off its own spawn on the map, where others leave one again
// within 100 ticks. The shops come first, as they are on the way; the spawn costs a walk of its own, and some 310 ticks beside
// it: another player's Bucket there would end the status, so it is watched until it is surely the map's (lib/hidden-drops.ts).
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';
import { phase, type Phase, type PhaseOptions, type PlanView } from '@conductor/lib/plan';
import { lacksToWaitFor } from '@conductor/lib/restock';
import type { EndedRun } from '@conductor/lib/task';
import pickup from '@conductor/tasks/pickup';

const SPOTS = {
    /** Two of them at the farm south of Falador, 52 run ticks from Rimmington. */
    Bucket: { x: 3023, z: 3290, level: 0, radius: 6 },
    /** On the top floor of Draynor Manor, 132 from Lumbridge. */
    Tinderbox: { x: 3112, z: 3369, level: 2, radius: 3 },
};
type Lying = keyof typeof SPOTS;

const unsold = (item: string) => `unsold-${item}`;
const missed = (item: string) => `not-lying-${item}`;
const toFetch = (v: PlanView, item: string) => v.count(missed(item)) === 0;

/**
 * For a purchase of `items` (plans/lib/shelves.ts `shopping`, or `buy`): the options that have the plan go on where its last shop
 * had none, and the phases that pick them up then, to go before the purchase. `short`: how many are still wanted. Looked for
 * in vain, they are the shops' again, and the route waits for those. `insteadOf`: another item of the purchase, by the one that does as well.
 */
export function offGround(
    items: readonly Lying[],
    short: (v: PlanView, item: Lying) => number,
    insteadOf: Readonly<Record<string, Lying>> = {},
) {
    const lacks = (r: EndedRun) => lacksToWaitFor(r).map(l => insteadOf[l.item] ?? l.item);
    const opts: Pick<PhaseOptions, 'counts' | 'elsewhere'> = {
        counts: r => (r.status === 'done' ? [] : lacks(r).map(unsold)),
        elsewhere: (r, v) => lacks(r).some(item => items.includes(item as Lying) && toFetch(v, item)),
    };
    const phases = items.map((item): Phase =>
        phase(
            pickup,
            v => ({
                area: SPOTS[item],
                items: [{ item, count: v.inv(item) + Math.max(1, short(v, item)), tiles: ITEM_SPAWNS[item] }],
                maxWaitTicks: 750, // it may be gone (100 ticks), and is watched for 310 then
            }),
            {
                name: `pick-${item.toLowerCase()}`,
                when: v => v.count(unsold(item)) > 0 && toFetch(v, item) && short(v, item) > 0,
                obtains: [item],
                counts: r => (r.inventoryDelta[item] ? [] : [missed(item)]),
                onFail: 'continue',
            },
        ),
    );
    return { opts, phases };
}
