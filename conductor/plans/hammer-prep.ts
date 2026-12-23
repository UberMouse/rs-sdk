// A Hammer for an account that a death left none: Lumbridge's general store sells one (5 gp).
import { retryStocked } from '@conductor/lib/on-fail';
import { definePlan } from '@conductor/lib/plan';
import { bankAt, buy, one, upTo } from '@conductor/plans/lib/phases';

export default definePlan({
    name: 'hammer-prep',
    description: "A Hammer from the bank, or from Lumbridge's general store.",
    until: v => v.inv('Hammer') > 0,
    phases: [
        bankAt('fetch', undefined, { take: [upTo('Coins', 20), upTo('Hammer', 1)] }, v => v.runs('fetch') === 0, {
            optionalItems: ['Coins', 'Hammer'],
        }),
        buy('shop-hammer', 'Shop keeper', { x: 3212, z: 3246 }, one('Hammer'), undefined, {
            onFail: retryStocked,
            maxFails: 3,
        }),
    ],
});
