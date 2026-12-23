// Merlin's Crystal prep: Bread, Tinderbox, Bucket. Banked ones first (upTo skips what the bank lacks), then the default
// shops: Lumbridge general store (Tinderbox, Bucket), Ardougne baker's stall (Bread).
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { definePlan, phase } from '@conductor/lib/plan';
import { buy } from '@conductor/plans/lib/phases';
import { takeRunes } from '@conductor/plans/lib/rune-kit';
import bank from '@conductor/tasks/bank';

const bread = (v: { inv(i: string): number }) => v.inv('Bread');
export default definePlan({
    name: 'merlins-prep',
    description: "Merlin's Crystal prep: bread, tinderbox and bucket from the bank or the default shops.",
    until: v => bread(v) > 0 && v.inv('Tinderbox') > 0 && v.inv('Bucket') > 0 && v.inv('Swordfish') >= 8,
    // No phase gets the swordfish but the bank.
    bankNeeds: [{ item: 'Swordfish', count: 8 }],
    needsUnless: v => v.questDone('arthur') || v.held('Excalibur') > 0,
    progress: v => [bread(v), v.inv('Tinderbox'), v.inv('Bucket'), v.runs('bank-prep')].join('|'),
    phases: [
        phase(
            bank,
            {
                depositAllExcept: [
                    'Coins',
                    'Bread',
                    'Tinderbox',
                    'Bucket',
                    'Swordfish',
                    // the quest's own items, should the prep run on a quest under way
                    'Excalibur',
                    'Insect repellent',
                    'Bucket of wax',
                    'Black candle',
                    'Lit black candle',
                    'Bat bones',
                    ...TELEPORT_KIT,
                ],
                withdraw: [
                    { item: 'Bucket', count: 1, upTo: true },
                    { item: 'Tinderbox', count: 1, upTo: true },
                    { item: 'Bread', count: 1, upTo: true },
                    // up to 12, not 12 more: a prep started again would fill the pack and have no room for the bread
                    { item: 'Swordfish', count: 12, upTo: true, fillTo: { items: ['Swordfish'], count: 12 } },
                    // for whatever of bread, tinderbox and bucket the bank has none of
                    { item: 'Coins', count: 30, upTo: true },
                    ...takeRunes,
                ],
            },
            { name: 'bank-prep', when: v => v.runs('bank-prep') === 0, optionalItems: TELEPORT_KIT },
        ),
        buy(
            'buy-bread',
            'Baker',
            { x: 2656, z: 3314 },
            [{ item: 'Bread', count: 1 }],
            v => bread(v) === 0 && v.runs('bank-prep') > 0,
            { obtains: ['Bread'] },
        ),
        buy(
            'buy-tinderbox-bucket',
            'Shop keeper',
            { x: 3212, z: 3247 },
            [
                { item: 'Tinderbox', count: 1, maxUnitPrice: 10 },
                { item: 'Bucket', count: 1, maxUnitPrice: 10 },
            ],
            v => (v.inv('Tinderbox') === 0 || v.inv('Bucket') === 0) && v.runs('bank-prep') > 0,
            { obtains: ['Tinderbox', 'Bucket'] },
        ),
    ],
});
