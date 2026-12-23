// Nature Spirit's Silver bar from the East Ardougne silver merchant, the coins from the bank. The shop is every player's
// and holds one bar, one back in 1,000 ticks (area_ardougne_east/configs/ardougne_east.inv), so a sold-out shelf is
// waited for. The baker stands beside him: Death Plateau's ten Bread are bought first. With the
// mould in the bank (shantay-shopping buys it) the sickle is cast at the furnace west of the shop, 36 ticks off, and the quest
// skips Al Kharid; the runes for the cast to Lumbridge after it come along.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { TREE_KIT } from '@conductor/plans/knife-prep';
import { bakerAsked, bakerStop, LOAF_GP, loavesShort } from '@conductor/plans/lib/baker';
import { owned } from '@conductor/plans/lib/ironman';
import { bankAt, F, upTo } from '@conductor/plans/lib/phases';
import { takeRunes } from '@conductor/plans/lib/rune-kit';
import interact from '@conductor/tasks/interact';
import shop from '@conductor/tasks/shop';
import wait from '@conductor/tasks/wait';

const BAR = 'Silver bar';
export const MOULD = 'Sickle mould';
export const SICKLE = 'Silver sickle';
/** The furnace yew-kit smelts at. */
const FURNACE = { x: 2601, z: 3310, tolerance: 3 };
/** The most paid for it (150 on a full shelf). */
const PRICE = 200;

const LOAVES = 10;
/** The bread is still to be asked for. */
const breadWanted = (v: PlanView) => !v.questDone('death') && !bakerAsked(v) && loavesShort(v, LOAVES) > 0;
/** Coins for what is still to be bought here. */
const purse = (v: PlanView) => PRICE + (breadWanted(v) ? loavesShort(v, LOAVES) * LOAF_GP : 0);

/** The bar is there, and the sickle too where there is a mould for it. */
const made = (v: PlanView) =>
    owned(v, SICKLE) > 0 || (owned(v, BAR) > 0 && (owned(v, MOULD) === 0 || v.lastFailed('cast-sickle')));

export default definePlan({
    name: 'silver-bar',
    description: 'A Silver bar from the Ardougne silver merchant, waiting out an empty shelf',
    bankNeeds: [{ item: 'Coins', count: PRICE }],
    needsUnless: v => v.coins >= PRICE || owned(v, BAR) > 0,
    until: made,
    phases: [
        bankAt(
            'coins',
            place('bank:ardougne-south-bank').area(3),
            {
                keep: ['Coins', BAR, MOULD, SICKLE, ...TELEPORT_KIT, ...TREE_KIT],
                take: [...takeRunes, upTo(MOULD, 1), upTo(BAR, 1), upTo('Coins', 1_000)],
            },
            v =>
                v.free === 0 ||
                (v.coins < purse(v) && v.bank('Coins') !== 0) ||
                [MOULD, BAR].some(i => (v.bank(i) ?? 0) > 0),
            { optionalItems: [MOULD, BAR, ...TELEPORT_KIT] },
        ),
        bakerStop(LOAVES, v => v.coins >= purse(v) && v.free > LOAVES && breadWanted(v)),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Furnace$',
                use: { item: BAR },
                at: FURNACE,
                choices: [SICKLE],
            },
            { name: 'cast-sickle', when: v => v.inv(BAR) > 0 && v.inv(MOULD) > 0, obtains: [SICKLE], ...F(2) },
        ),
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
                when: v => v.inv(BAR) === 0 && v.coins >= PRICE && v.free > 0 && v.runs('buy') === v.runs('restock'),
                follows: true,
            },
        ),
        phase(
            wait,
            { ticks: 200 },
            { name: 'restock', when: v => v.inv(BAR) === 0 && v.runs('buy') > v.runs('restock'), follows: true },
        ),
    ],
});
