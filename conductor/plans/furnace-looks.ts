// furnace-platebodies for an account whose Nature runes ran out: every so many bars it goes to look at the Magic Guild's
// shelf, 75 tiles south of the rocks, and buys what the coins pay for. A server restart fills the shelf, at no known hour, and a
// rune saves some 14 ticks. With a few loads' worth it ends `natures`, and the loop at Port Khazard goes on.
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import furnace from '@conductor/plans/furnace-platebodies';
import { barsShort, buyEntries, GUILD_STORE, owned, runePrice, xpOf } from '@conductor/plans/lib/ironman';
import { NATURE } from '@conductor/plans/lib/nature-shelf';
import { upTo } from '@conductor/plans/lib/phases';
import { seesShelf } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

/** Bars made between two looks, some 2,800 ticks at the furnace; a look costs about 150 (computed). */
const BARS_A_LOOK = 100;
/** Kept over a restart, or it would look again for every hundred bars already banked. */
const LOOKED = 'furnace-look';
/** Three loads of 25: under that the move to the other rocks does not pay. */
export const WORTH_A_MOVE = 75;
const LOOK_COINS = WORTH_A_MOVE * runePrice(20, 1000);
const southBank = { ...place('bank:ardougne-south-bank').area(3), level: 0 };

const inStore = (v: PlanView) => v.within({ ...GUILD_STORE, radius: 6 });
/** The first is due at a hundred bars: the loop before saw the shelf empty. */
const due = (v: PlanView) =>
    v.level('Smithing') < 99 &&
    !natures(v) &&
    barsShort(v) >= WORTH_A_MOVE &&
    owned(v, 'Iron bar') >= BARS_A_LOOK * (v.count(LOOKED) + 1) &&
    v.inv('Iron ore') + v.inv('Iron bar') === 0 &&
    owned(v, 'Coins') >= LOOK_COINS;

/** Enough for the loop: nothing here is done any more, or the furnace's phases would never let the plan end. */
const natures = (v: PlanView) => barsShort(v) > 0 && owned(v, NATURE) >= Math.min(WORTH_A_MOVE, barsShort(v));

// The method's figures are of furnace-platebodies alone.
const { method: _, ...base } = furnace;

export default definePlan({
    ...base,
    name: 'furnace-looks',
    description: `${furnace.description}; now and then a look for Nature runes at the Magic Guild`,
    deadEnds: {
        ...furnace.deadEnds,
        natures,
    },
    keptCounts: [LOOKED],
    progress: v => `${xpOf(v, 'Smithing')}|${xpOf(v, 'Mining')}|${owned(v, NATURE)}`,
    requires: {
        ...Object.fromEntries(Object.entries(furnace.requires ?? {}).filter(([why]) => !why.startsWith('Mining '))),
        ...levelAtLeast('Mining', 31),
    },
    phases: [
        phase(shop, v => ({ npc: 'Magic Store owner', patience: 0, buy: buyEntries(NATURE, barsShort(v)) }), {
            name: 'look',
            when: v => due(v) && inStore(v) && v.coins > 0,
            onFail: 'continue',
            counts: seesShelf(LOOKED),
            obtains: [NATURE],
        }),
        phase(
            bank,
            { area: southBank, withdraw: [upTo('Coins', 1_000_000)] },
            { name: 'look-coins', when: v => due(v) && !inStore(v) && (v.bank('Coins') ?? 0) > 0 },
        ),
        phase(travel, { to: GUILD_STORE, tolerance: 3 }, { name: 'to-store', when: v => due(v) && !inStore(v) }),
        ...furnace.phases.map(p => ({ ...p, when: (v: PlanView) => !natures(v) && (p.when?.(v) ?? true) })),
    ],
});
