// Withdraw staff + 100k + mithril, wear staff, Zanaris Jakut buys Dragon longsword, wield it, bank staff.
import { definePlan, type PlanView } from '@conductor/lib/plan';
import { at, bankAt, buy, locOp, one, tile, walk, wear } from '@conductor/plans/lib/phases';
import { pz, wears } from '@conductor/plans/lib/view';

const wornStaff = (v: PlanView) => wears(v, /^dramen staff$/i);
const wornDL = (v: PlanView) => wears(v, /^dragon longsword$/i);

export default definePlan({
    name: 'buy-dragon-longsword',
    description: 'Buy and wield a Dragon longsword at Jakut, Zanaris.',
    // Jakut asks 100,000 gp: the bank and pack must hold it until the sword is bought.
    bankNeeds: [{ item: 'Coins', count: 100000 }],
    needsUnless: v => v.inv('Dragon longsword') > 0 || wornDL(v),
    until: v => v.runs('bank-end') > 0,
    phases: [
        wear('wear-armour', ['Mithril platebody', 'Mithril platelegs'], v => v.inv('Mithril platebody') > 0, {
            maxFails: 2,
        }),
        bankAt(
            'bank-end',
            { x: 3153, z: 9578, radius: 4 },
            { keep: [] },
            v => wornDL(v) && v.inv('Dragon longsword') === 0 && v.inv('Dramen staff') > 0,
            { maxFails: 2 },
        ),
        wear('wield-dl', ['Dragon longsword'], v => v.inv('Dragon longsword') > 0, { maxFails: 2 }),
        walk(
            'to-zanaris',
            { x: 3212, z: 9551 },
            v => pz(v) < 9000 && wornStaff(v) && v.inv('Coins') >= 100000 && !wornDL(v),
            { maxFails: 2 },
            { tolerance: 3 },
        ),
        locOp(
            'pay-door',
            '^Sturdy door$',
            '^Open$',
            at(3236, 9558),
            v => pz(v) > 9000 && v.inv('Diamond') > 0 && wornStaff(v) && v.inv('Coins') >= 100000 && !wornDL(v),
            { maxFails: 3 },
            { tile: tile(3238, 9558), choices: ['Okay'] },
        ),
        buy(
            'buy',
            'Jakut',
            { x: 3252, z: 9572 },
            [{ item: 'Dragon longsword', count: 1, maxUnitPrice: 100000 }],
            v => v.inv('Diamond') === 0 && pz(v) > 9000 && wornStaff(v) && v.inv('Coins') >= 100000 && !wornDL(v),
            { maxFails: 2 },
        ),
        wear('wear-staff', ['Dramen staff'], v => v.inv('Dramen staff') > 0 && v.inv('Coins') >= 100000 && !wornDL(v), {
            maxFails: 2,
        }),
        bankAt(
            'bank-kit',
            { x: 2657, z: 3285, radius: 4 },
            {
                keep: [],
                take: [
                    ...one('Dramen staff'),
                    { item: 'Coins', count: 100000 },
                    ...one('Mithril platebody', 'Mithril platelegs'),
                ],
            },
            v => v.inv('Dramen staff') === 0 && !wornStaff(v) && !wornDL(v) && v.inv('Dragon longsword') === 0,
            { maxFails: 2 },
        ),
    ],
});
