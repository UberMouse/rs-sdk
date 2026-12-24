// The Staff of fire yew-alch alchs with, for an account that got none at the Magic leg or the Guild (yew-kit): one look at
// Zaff's, and Fire runes from Aubury beside him while that shelf is bare too. The runes cost some 9,000 coins on top of the
// half yew-kit bought, about 500 ticks of knights; his next staff may be 1,000 ticks off, and others wait for it.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { buyEntries, owned, yewFiresShort } from '@conductor/plans/lib/ironman';
import { bankAt, buy, upTo } from '@conductor/plans/lib/phases';
import { seesShelf } from '@conductor/plans/lib/view';
import shop from '@conductor/tasks/shop';

const STAFF = 'Staff of fire';
/** The staff, or the runes: what half the casts take, bought up from the shelf's low price. */
export const FIRE_COINS = 9_500;

const staffHeld = (v: PlanView) => v.held(STAFF) + (v.bank(STAFF) ?? 0);
const asked = (v: PlanView) => v.count('zaff') > 0;
/** Twenty casts: with fewer the shelf is waited for. */
const LEAST_FIRES = 100;
/** Enough to begin the yews: the bows left without a rune are banked. */
export const firesDo = (v: PlanView) => owned(v, 'Fire rune') >= LEAST_FIRES;
/** The bows can be alched: with the staff, or with runes for all of them, or as many as the coins and the shelf gave. */
const fired = (v: PlanView) =>
    staffHeld(v) > 0 || (asked(v) && (yewFiresShort(v) === 0 || (v.runs('fire-runes') > 0 && firesDo(v))));

export default definePlan({
    name: 'zaff-fire',
    description: "A Staff of fire from Zaff, or Fire runes from Aubury for the yews' alching while his shelf is bare",
    until: fired,
    progress: v => [staffHeld(v), owned(v, 'Fire rune'), v.coins].join('|'),
    phases: [
        bankAt(
            'coins',
            undefined,
            { keep: ['Coins'], take: [upTo('Coins', FIRE_COINS)] },
            v => v.coins < FIRE_COINS && v.runs('coins') === 0,
        ),
        buy(
            'zaff',
            'Zaff',
            { x: 3203, z: 3433 },
            [{ item: STAFF, count: 1 }],
            v => !asked(v),
            { onFail: 'retry', maxFails: 3, counts: seesShelf('zaff') },
            { patience: 0 },
        ),
        phase(
            shop,
            v => ({
                npc: 'Aubury',
                at: { x: 3253, z: 3401 },
                buy: buyEntries('Fire rune', Math.max(1, yewFiresShort(v))),
            }),
            { name: 'fire-runes', when: v => v.runs('fire-runes') === 0 },
        ),
    ],
});
