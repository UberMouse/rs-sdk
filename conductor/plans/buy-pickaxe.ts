// Nurmof's Rune pickaxe, or the Adamant one beside it while his only Rune one is sold: a tick more an ore in part 6's loop
// and in part 9's essence mine, and no wait of up to 700 ticks. The route asks for the Rune one again when it passes
// Falador (routes/ironman-7-herblore.ts).
import { exact, type Intent } from '@conductor/lib/intents';
import { definePlan, type PlanView } from '@conductor/lib/plan';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { owned } from '@conductor/plans/lib/ironman';
import { bankAt, buy, upTo } from '@conductor/plans/lib/phases';
import { seesShelf } from '@conductor/plans/lib/view';

const RUNE = exact('Rune pickaxe', 'the fastest, one on his shelf');
const ADAMANT = exact('Adamant pickaxe', 'the next best on the same counter');
/** What the plans that mine for the 99s take. */
export const GOOD_PICK: Intent = { best: 'pickaxe', where: { mineDelay: { max: 3 } } };
export const PICK_PRICE = 32_000;
const ADAMANT_PRICE = 3_500;
/** In the Dwarven Mine under Falador. */
const NURMOF = { x: 2998, z: 9844 };

export const hasRunePick = (v: PlanView) => owned(v, RUNE) + v.worn(RUNE) > 0;
export const hasGoodPick = (v: PlanView) => v.held(GOOD_PICK) + (v.bank(GOOD_PICK) ?? 0) > 0;
const asked = (v: PlanView) => v.count('rune') > 0;
/** What is still to be paid. */
const price = (v: PlanView) => (asked(v) ? ADAMANT_PRICE : PICK_PRICE);

export default definePlan({
    name: 'buy-pickaxe',
    description: "Nurmof's Rune pickaxe, or his Adamant one when the Rune one is sold and no such pickaxe is owned",
    until: v => hasRunePick(v) || (asked(v) && hasGoodPick(v)),
    phases: [
        bankAt(
            'coins',
            undefined,
            { keep: ['Coins', ...TELEPORT_KIT], take: [upTo('Coins', 40_000)] },
            v => v.coins < price(v) && v.bank('Coins') !== 0,
        ),
        buy('rune', 'Nurmof', NURMOF, [{ item: RUNE, count: 1, maxUnitPrice: PICK_PRICE }], v => !asked(v), {
            onFail: 'retry',
            maxFails: 3,
            counts: seesShelf('rune'),
        }),
        buy(
            'adamant',
            'Nurmof',
            NURMOF,
            [{ item: ADAMANT, count: 1, maxUnitPrice: ADAMANT_PRICE }],
            v => !hasGoodPick(v),
            undefined,
            // two, one back in 500 ticks
            { patience: 750 },
        ),
    ],
});
