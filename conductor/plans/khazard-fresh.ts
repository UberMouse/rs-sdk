// khazard-platebodies for an account that comes with some of its Nature runes and earns the rest as it goes: the Magic
// Guild's store is beside the Yanille anvil, so between two loads the banked coins of the alched platebodies are spent there.
// It starts at Mining 31, with an Adamant pickaxe.
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import khazard from '@conductor/plans/khazard-platebodies';
import {
    barsShort,
    buyEntries,
    GUILD_STORE,
    MAGIC_PER_CAST,
    magicSmithingDone,
    owned,
    runePrice,
    xpOf,
} from '@conductor/plans/lib/ironman';
import { upTo } from '@conductor/plans/lib/phases';
import { IRON_PLATEBODY } from '@conductor/plans/lib/named';
import { MAX_XP } from '@conductor/lib/xp';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const NATURE = 'Nature rune';
const STAFF = 'Staff of fire';
const NATURE_COST = 20;
/** A load's 25 casts and its 5 platebodies. */
const LOAD = 30;
/** Runes a visit must be able to pay for at an emptied shelf's price: under a load it is not worth the 50 ticks. */
const VISIT_COINS = LOAD * runePrice(NATURE_COST, 1000);
const yanille = { ...place('bank:yanille-bank').area(3), level: 0 };

/** Natures to both 99s: every ore's cast and every platebody's. */
export const naturesLeft = (v: PlanView): number => {
    const bars = Math.max(barsShort(v), Math.ceil(Math.max(0, MAX_XP - xpOf(v, 'Magic')) / MAGIC_PER_CAST));
    return Math.ceil(bars * 1.2);
};
const short = (v: PlanView) => Math.max(0, naturesLeft(v) - owned(v, NATURE));
/** Before the runes take the last coin. */
const staff = (v: PlanView) => (v.held(STAFF) + owned(v, STAFF) === 0 ? [{ item: STAFF, count: 1, minCount: 0 }] : []);
const inStore = (v: PlanView) => v.within({ ...GUILD_STORE, radius: 6 });
/** Between two loads: nothing to heat or to forge is held. */
const between = (v: PlanView) => v.inv('Iron ore') + v.inv('Iron bar') === 0;
/** Too few for the platebodies held and the next load. */
const low = (v: PlanView) => owned(v, NATURE) < Math.min(LOAD + v.inv(IRON_PLATEBODY), naturesLeft(v));
/** The shelf gave less than the coins would have paid for: nothing more is asked of it before the next low. */
const bought = (v: PlanView) => v.last?.phase === 'top-up';
const paid = (v: PlanView) => owned(v, 'Coins') >= VISIT_COINS;
const topUp = (v: PlanView) =>
    !magicSmithingDone(v) && short(v) > 0 && paid(v) && !bought(v) && (inStore(v) || (between(v) && low(v)));

export default definePlan({
    ...khazard,
    name: 'khazard-fresh',
    description: `${khazard.description}, the Nature runes topped up at the Magic Guild from the alched coins`,
    requires: {
        ...Object.fromEntries(Object.entries(khazard.requires ?? {}).filter(([why]) => !why.startsWith('Mining '))),
        ...levelAtLeast('Mining', 31),
    },
    phases: [
        phase(
            bank,
            { area: yanille, withdraw: [upTo('Coins', 1_000_000)] },
            { name: 'take-coins', when: v => topUp(v) && (v.bank('Coins') ?? 0) > 0 && !inStore(v) },
        ),
        phase(
            travel,
            { to: GUILD_STORE, tolerance: 3 },
            { name: 'to-store', when: v => topUp(v) && !inStore(v) && v.coins >= VISIT_COINS },
        ),
        phase(shop, v => ({ npc: 'Magic Store owner', buy: [...staff(v), ...buyEntries(NATURE, short(v))] }), {
            name: 'top-up',
            when: v => topUp(v) && inStore(v) && v.coins > 0,
            onFail: 'continue',
            obtains: [NATURE, STAFF],
        }),
        ...khazard.phases,
    ],
});
