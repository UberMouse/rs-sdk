// The Staff of air and Staff of fire from Zaff, whichever is owned neither held nor banked. The Magic leg buys what his
// shelf holds (magic-blast-giants), and the later legs' kits need both: yew-alch and superheat the fire one, goutweed and
// goutweed-potions the air one. Other players empty the shelf; it holds two of each and one comes back in 1,000 ticks.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt, F, upTo } from '@conductor/plans/lib/phases';
import { owned } from '@conductor/plans/lib/ironman';
import shop from '@conductor/tasks/shop';
import wait from '@conductor/tasks/wait';

const STAVES = ['Staff of air', 'Staff of fire'] as const;
/** Two staves at a drained shelf's price and to spare. */
export const STAFF_COINS = 4_000;
/** 40 waits of 50 ticks: two restocks. */
const WAITS = 40;

const missing = (v: PlanView) => STAVES.filter(s => owned(v, s) === 0);
const short = (v: PlanView) => v.coins < STAFF_COINS && v.runs('coins') === 0;

export default definePlan({
    name: 'zaff-staves',
    description: 'Buys the Staff of air and Staff of fire the account lacks from Zaff, waiting for his shelf',
    until: v => missing(v).length === 0,
    progress: v => [missing(v).length, v.runs('await'), v.coins].join('|'),
    maxIdlePhases: 6,
    phases: [
        bankAt('coins', undefined, { keep: ['Coins'], take: [upTo('Coins', STAFF_COINS)] }, short),
        phase(
            shop,
            (v: PlanView) => ({
                npc: 'Zaff',
                at: { x: 3203, z: 3433 },
                buy: missing(v).map(item => ({ item, count: 1, minCount: 0 })),
            }),
            { name: 'zaff', when: v => !short(v) && v.runs('zaff') <= v.runs('await'), ...F(WAITS) },
        ),
        phase(wait, { ticks: 50 }, { name: 'await', when: v => v.runs('await') < WAITS }),
    ],
});
