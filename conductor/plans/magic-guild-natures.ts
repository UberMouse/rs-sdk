// Nature runes from the Magic Guild store (Yanille, level 1 of the Wizards' Guild): walk in, buy NATURES in one visit.
// The store holds 1000 at 20 gp and each unit bought lifts the price by 1% of base (0.2 gp), so n cost 20n + 0.1n^2 gp
// (measured 2026-12-21: 40 cost 940, the next 40 1,260, the next 60 2,490; 700 = 63,000 gp, 820 = 83,600, 1000 = 120,000); it restocks 1 per 300 ticks (30 an hour at 400 ms ticks), so a second batch soon after
// pays the ramp again: buy once, then wait out the restock before the next visit. 700 = the 678 Superheat casts of
// Magic 66 -> 99 (1,325 Magic XP each); 820 also covers the ~811 iron ore Smithing 87 -> 99 takes at
// ~679 Smithing XP per ore through the platebody loop (superheat-banked), whose casts run on to Magic 99 on the way.
// The buy is split in BATCHES entries of the same item: one buy call has a 150-tick deadline (82 Buy-10 packets for 820
// would exceed it), so each entry is its own trade with its own deadline and baselines from the count it holds at its
// start. maxUnitPrice is checked at each entry's opening price, which the earlier entries have already ramped, so only
// the first entry carries it (20 = the full-stock price: a part-depleted shop is refused before any coin is spent).
// The buy adds NATURES to what is held, so the plan requires none held at the start.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const BATCHES = 4;
const BATCH = 205;
const NATURES = BATCHES * BATCH;
const FULL_STOCK_PRICE = 20;
const store = { x: 2595, z: 3088, level: 1 };
const COINS = 85000;
const inStore = (v: PlanView) => v.within({ ...store, radius: 6 });

export default definePlan({
    name: 'magic-guild-natures',
    description:
        'Buy 820 Nature runes at the Magic Guild store in Yanille in one visit, as 4 trades of 205 (Magic 66, none held, about 84k gp)',
    requires: {
        'Magic 66+ (the Guild door)': v => v.level('Magic') >= 66,
        'no Nature runes held (the buy adds to them)': v => v.inv('Nature rune') === 0,
    },
    kit: [{ item: 'Coins', count: COINS }],
    until: v => v.inv('Nature rune') >= NATURES,
    phases: [
        phase(
            shop,
            {
                npc: 'Magic Store owner',
                buy: Array.from({ length: BATCHES }, (_, i) => ({
                    item: 'Nature rune',
                    count: BATCH,
                    ...(i === 0 ? { maxUnitPrice: FULL_STOCK_PRICE } : {}),
                })),
            },
            { name: 'buy', when: v => inStore(v) },
        ),
        phase(travel, { to: store, tolerance: 3 }, { name: 'to-store', when: v => !inStore(v) }),
    ],
});
