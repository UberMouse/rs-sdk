// The first look at the Magic Guild's shelf, before the Nature runes' coins are earned: the staff of the loop, as many runes
// as the coins left pay for, and the count, which the shelf memory keeps for every later plan. With too few for Magic 99
// (plans/lib/nature-shelf.ts) no coins are earned for them.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { buyEntries, GUILD_STORE, owned } from '@conductor/plans/lib/ironman';
import { NATURE, naturesForMagic } from '@conductor/plans/lib/nature-shelf';
import { walk } from '@conductor/plans/lib/phases';
import { seesShelf } from '@conductor/plans/lib/view';
import shop from '@conductor/tasks/shop';

const STAFF = 'Staff of fire';
export const ownsStaff = (v: PlanView) => v.held(STAFF) + (v.bank(STAFF) ?? 0) > 0;
const short = (v: PlanView) => Math.max(0, naturesForMagic(v) - owned(v, NATURE));
const looked = (v: PlanView) => v.count('looked') > 0;

export default definePlan({
    name: 'guild-look',
    description: "The Magic Guild's Staff of fire, what Nature runes the coins pay for, and a look at how many it has",
    requires: { 'Magic 66+ (the Guild door)': v => v.level('Magic') >= 66 },
    until: v => looked(v) && ownsStaff(v),
    // Two on the shelf, one back in 1,000 ticks: the loop asks again.
    deadEnds: { 'no-staff': v => looked(v) && !ownsStaff(v) },
    progress: v => `${v.coins}|${owned(v, NATURE)}`,
    phases: [
        phase(
            shop,
            v => ({
                npc: 'Magic Store owner',
                patience: 0,
                buy: [
                    ...(ownsStaff(v) ? [] : [{ item: STAFF, count: 1, minCount: 0 }]),
                    ...buyEntries(NATURE, Math.max(1, short(v))),
                ],
            }),
            {
                name: 'look',
                when: v => !looked(v) && v.within({ ...GUILD_STORE, radius: 6 }),
                onFail: 'continue',
                maxFails: 3,
                counts: seesShelf('looked'),
                obtains: [STAFF, NATURE],
            },
        ),
        walk('to-store', GUILD_STORE, v => !looked(v), { onFail: 'retry', maxFails: 3 }, { tolerance: 3 }),
    ],
});
