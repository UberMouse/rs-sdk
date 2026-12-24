// The first look at the Magic Guild's shelf, before the Nature runes' coins are earned: the staff of the loop first, then as
// many runes as the coins pay for past the purse of the Knight's Sword's errands, and the count, which the shelf memory keeps for every later plan. With too few for Magic 99
// (plans/lib/nature-shelf.ts) no coins are earned for them.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { buyEntries, GUILD_STORE, owned } from '@conductor/plans/lib/ironman';
import { NATURE, naturesFor, naturesForMagic, onShelf } from '@conductor/plans/lib/nature-shelf';
import { walk } from '@conductor/plans/lib/phases';
import { TRIP_PURSE } from '@conductor/plans/lib/sail';
import { seesShelf } from '@conductor/plans/lib/view';
import shop from '@conductor/tasks/shop';

const STAFF = 'Staff of fire';
export const ownsStaff = (v: PlanView) => v.held(STAFF) + (v.bank(STAFF) ?? 0) > 0;
const inStore = (v: PlanView) => v.within({ ...GUILD_STORE, radius: 6 });
/** What the coins past the purse pay for of the runes still missing. */
const affordable = (v: PlanView) =>
    naturesFor(v, v.coins - TRIP_PURSE, Math.max(0, naturesForMagic(v) - owned(v, NATURE)));
const looked = (v: PlanView) => v.count('looked') > 0 || (onShelf(v) !== undefined && affordable(v) === 0);
const asked = (v: PlanView) => v.count('asked') > 0;

export default definePlan({
    name: 'guild-look',
    description: "The Magic Guild's Staff of fire, what Nature runes the coins pay for, and a look at how many it has",
    requires: { 'Magic 66+ (the Guild door)': v => v.level('Magic') >= 66 },
    until: v => ownsStaff(v) && looked(v),
    // short of the staff's price the look is all it comes for
    kit: [{ item: 'Coins', count: 1, optional: true }],
    // Two on the shelf, one back in 1,000 ticks: the loop asks again, with the coins unspent.
    deadEnds: { 'no-staff': v => asked(v) && !ownsStaff(v) },
    progress: v => `${v.coins}|${owned(v, NATURE)}`,
    phases: [
        walk('to-store', GUILD_STORE, v => !inStore(v), { onFail: 'retry', maxFails: 3 }, { tolerance: 3 }),
        phase(
            shop,
            { npc: 'Magic Store owner', patience: 0, buy: [{ item: STAFF, count: 1, minCount: 0 }] },
            {
                name: 'staff',
                when: v => !ownsStaff(v) && !asked(v),
                onFail: 'continue',
                maxFails: 3,
                counts: seesShelf('asked'),
            },
        ),
        phase(shop, v => ({ npc: 'Magic Store owner', patience: 0, buy: buyEntries(NATURE, affordable(v)) }), {
            name: 'look',
            when: v => ownsStaff(v) && !looked(v) && affordable(v) > 0,
            onFail: 'continue',
            maxFails: 3,
            counts: seesShelf('looked'),
            obtains: [NATURE],
        }),
    ],
});
