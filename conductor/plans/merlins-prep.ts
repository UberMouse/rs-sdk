// Merlin's Crystal prep: Bread, Tinderbox, Bucket. Banked ones first (upTo skips what the bank lacks), then the default
// shops: Lumbridge general store (Tinderbox, Bucket), Ardougne baker's stall (Bread).
import { tiers } from '@conductor/lib/intents';
import { PLAIN_FOOD } from '@conductor/lib/food';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { definePlan } from '@conductor/lib/plan';
import { bankAt, buy, upTo } from '@conductor/plans/lib/phases';
import { takeRunes } from '@conductor/plans/lib/rune-kit';
import { BREAD, EXCALIBUR } from '@conductor/plans/lib/named';
import { breadToHold } from '@conductor/plans/lib/stall-bread';

const bread = (v: { inv(i: string): number }) => v.inv(BREAD);

export default definePlan({
    name: 'merlins-prep',
    description: "Merlin's Crystal prep: bread, tinderbox and bucket from the bank or the default shops.",
    until: v => bread(v) > 0 && v.inv('Tinderbox') > 0 && v.inv('Bucket') > 0 && v.inv(PLAIN_FOOD) >= 8,
    // No phase gets the food but the bank.
    bankNeeds: [{ item: PLAIN_FOOD, count: 8 }],
    needsUnless: v => v.questDone('arthur') || v.held(EXCALIBUR) > 0,
    progress: v => [bread(v), v.inv('Tinderbox'), v.inv('Bucket'), v.runs('bank-prep')].join('|'),
    phases: [
        bankAt(
            'bank-prep',
            undefined,
            {
                keep: [
                    'Coins',
                    BREAD,
                    'Tinderbox',
                    'Bucket',
                    ...tiers(PLAIN_FOOD),
                    // the quest's own items, should the prep run on a quest under way
                    EXCALIBUR,
                    'Insect repellent',
                    'Bucket of wax',
                    'Black candle',
                    'Lit black candle',
                    'Bat bones',
                    ...TELEPORT_KIT,
                ],
                take: [
                    upTo('Bucket', 1),
                    upTo('Tinderbox', 1),
                    upTo(BREAD, 1),
                    { fill: PLAIN_FOOD, count: 12 },
                    // for whatever of bread, tinderbox and bucket the bank has none of
                    upTo('Coins', 30),
                    ...takeRunes,
                ],
            },
            v => v.runs('bank-prep') === 0,
            { optionalItems: TELEPORT_KIT },
        ),
        ...breadToHold(1, v => v.runs('bank-prep') > 0),
        buy(
            'buy-tinderbox-bucket',
            'Shop keeper',
            { x: 3212, z: 3247 },
            v =>
                ['Tinderbox', 'Bucket']
                    .filter(item => v.inv(item) === 0)
                    .map(item => ({ item, count: 1, maxUnitPrice: 10 })),
            v => (v.inv('Tinderbox') === 0 || v.inv('Bucket') === 0) && v.runs('bank-prep') > 0,
            { obtains: ['Tinderbox', 'Bucket'] },
        ),
    ],
});
