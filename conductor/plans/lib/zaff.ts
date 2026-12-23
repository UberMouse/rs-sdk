// One staff from Zaff, when the account owns none. The Magic leg buys what his shelf holds (magic-blast-giants), and the
// later legs' kits need them: yew-alch and superheat the fire one, goutweed-potions the air one. Other players empty the
// shelf; it holds two of each and one comes back in 1,000 ticks.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt, F, upTo } from '@conductor/plans/lib/phases';
import shop from '@conductor/tasks/shop';
import wait from '@conductor/tasks/wait';

/** One staff at a drained shelf's price and to spare. */
export const STAFF_COINS = 2_000;
/** 20 waits of 50 ticks: one restock. A route that may wait logged out does that instead. */
const WAITS = 20;
const WAITS_SHORT = 2;
const waits = (v: PlanView) => (v.waitsOut ? WAITS_SHORT : WAITS);

const short = (v: PlanView) => v.coins < STAFF_COINS && v.runs('coins') === 0;
/** Held counts a worn one, which the legs that need a staff wear for their whole length. */
export const staffOwned = (v: PlanView, staff: 'Staff of air' | 'Staff of fire') =>
    v.held(staff) + (v.bank(staff) ?? 0);

export const zaffStaff = (name: string, staff: 'Staff of air' | 'Staff of fire') =>
    definePlan({
        name,
        description: `Buys a ${staff} from Zaff if the account owns none, waiting for his shelf`,
        until: v => staffOwned(v, staff) > 0,
        progress: v => [staffOwned(v, staff), v.runs('await'), v.coins].join('|'),
        maxIdlePhases: 6,
        phases: [
            bankAt('coins', undefined, { keep: ['Coins'], take: [upTo('Coins', STAFF_COINS)] }, short),
            phase(
                shop,
                { npc: 'Zaff', at: { x: 3203, z: 3433 }, buy: [{ item: staff, count: 1 }], patience: 0 },
                { name: 'zaff', when: v => !short(v) && v.runs('zaff') <= v.runs('await'), ...F(WAITS) },
            ),
            phase(wait, { ticks: 50 }, { name: 'await', when: v => v.runs('await') < waits(v) }),
        ],
    });
