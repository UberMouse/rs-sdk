// Nature Spirit's Silver bar from the East Ardougne silver merchant, the coins from the bank. The shop is every player's
// and holds one bar, one back in 1,000 ticks (area_ardougne_east/configs/ardougne_east.inv), so a sold-out shelf is
// waited for. The baker stands beside him: Death Plateau's ten Bread are bought first (the bar ends the plan).
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { TREE_KIT } from '@conductor/plans/knife-prep';
import { bakerAsked, bakerStop, LOAF_GP, loavesShort } from '@conductor/plans/lib/baker';
import { bankAt, upTo } from '@conductor/plans/lib/phases';
import shop from '@conductor/tasks/shop';
import wait from '@conductor/tasks/wait';

const BAR = 'Silver bar';
/** The most paid for it (150 on a full shelf). */
const PRICE = 200;

const LOAVES = 10;
/** The bread is still to be asked for. */
const breadWanted = (v: PlanView) => !v.questDone('death') && !bakerAsked(v) && loavesShort(v, LOAVES) > 0;
/** Coins for what is still to be bought here. */
const purse = (v: PlanView) => PRICE + (breadWanted(v) ? loavesShort(v, LOAVES) * LOAF_GP : 0);

export default definePlan({
    name: 'silver-bar',
    description: 'A Silver bar from the Ardougne silver merchant, waiting out an empty shelf',
    bankNeeds: [{ item: 'Coins', count: PRICE }],
    needsUnless: v => v.coins >= PRICE || v.inv(BAR) > 0,
    until: v => v.inv(BAR) > 0 || (v.bank(BAR) ?? 0) > 0,
    phases: [
        bankAt(
            'coins',
            place('bank:ardougne-south-bank').area(3),
            { keep: ['Coins', ...TREE_KIT], take: [upTo('Coins', 1_000)] },
            v => v.free === 0 || (v.coins < purse(v) && v.bank('Coins') !== 0),
        ),
        bakerStop(LOAVES, v => v.coins >= purse(v) && v.free > LOAVES && breadWanted(v)),
        // `follows` on both: a look at an empty shelf and the wait for it are no stall (at most 50 in a row)
        phase(
            shop,
            {
                npc: 'Silver merchant',
                at: { x: 2658, z: 3316 },
                buy: [{ item: BAR, count: 1, minCount: 0, maxUnitPrice: PRICE }],
            },
            {
                name: 'buy',
                when: v => v.coins >= PRICE && v.free > 0 && v.runs('buy') === v.runs('restock'),
                follows: true,
            },
        ),
        phase(wait, { ticks: 200 }, { name: 'restock', when: v => v.runs('buy') > v.runs('restock'), follows: true }),
    ],
});
