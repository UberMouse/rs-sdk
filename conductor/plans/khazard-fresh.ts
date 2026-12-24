// khazard-platebodies to Magic 99, or (plans/khazard-smithing.ts) to Smithing 99, for an account that comes with some of its
// Nature runes and earns the rest as it goes: every platebody is alched, and between two loads the banked coins are spent at
// the Magic Guild, beside the Yanille anvil. It starts at Smithing 15 and Mining 31. When the Guild's shelf does not reach Magic 99 it ends `short-shelf`.
import { definePlan, levelAtLeast, phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { ownsStaff } from '@conductor/plans/guild-look';
import khazard from '@conductor/plans/khazard-platebodies';
import { barsShort, buyEntries, GUILD_STORE, owned, runePrice } from '@conductor/plans/lib/ironman';
import { IRON_PLATEBODY } from '@conductor/plans/lib/named';
import { NATURE, naturesForMagic, onShelf, shortShelf } from '@conductor/plans/lib/nature-shelf';
import { upTo } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';

/** A load's 25 casts and its 5 platebodies. */
const LOAD = 30;
/** What a load costs at an emptied shelf's price (20 a rune, six times over): with less a visit brings under a load. */
const VISIT_COINS = LOAD * runePrice(20, 1000);
const yanille = { ...place('bank:yanille-bank').area(3), level: 0 };
const ROCKS = { x: 2631, z: 3142 };
/** khazard-platebodies' ways to leave platebodies unalched while the runes do not cover all of Smithing. */
const LEFT_OUT = new Set(['to-mine-dropping', 'drop-rest']);

const inStore = (v: PlanView) => v.within({ ...GUILD_STORE, radius: 6 });
const STAFF = 'Staff of fire';
const STAFF_COINS = 2_000;
/** Between two loads: nothing to heat or to forge is held. */
const between = (v: PlanView) => v.inv('Iron ore') + v.inv('Iron bar') === 0;
/** Under this the counter has sold all the purse pays for. */
const COUNTER_COINS = 200;
/** An iron platebody takes it; the first load passes it on the way, or not quite. */
const forges = (v: PlanView) => v.level('Smithing') >= 33;
const NEAR_YANILLE = 3105;
/** Runes on the shelf that pay for the way up to the counter: each saves 14 ticks on the furnace. */
const WORTH_A_VISIT = 10;
/** Under this a round of the loop makes its bars slower than the furnace does. */
const WORTH_A_ROUND = 8;
/** Nobody has looked yet: the shelf is seen before the first load. */
const unseen = (v: PlanView) => onShelf(v) === undefined;
const stocked = (v: PlanView) => (onShelf(v) ?? Infinity) >= WORTH_A_VISIT;
/** The staff is owned, or the shelf last seen had the runes for a few loads with it. */
const staffPays = (v: PlanView) => ownsStaff(v) || (onShelf(v) ?? Infinity) >= 3 * LOAD;
const justBought = (v: PlanView) => v.last?.phase === 'top-up';

// The method's figures are of khazard-platebodies alone.
const { method: _, ...base } = khazard;

/** The loop to 99 in `goal`. For Smithing the runes only heat ore, and platebodies are alched when they cover those too. */
export function natureLoop(name: string, goal: 'Magic' | 'Smithing') {
    const magic = goal === 'Magic';
    const trained = (v: PlanView) => v.level(goal) >= 99;
    const wanted = (v: PlanView) => (magic ? naturesForMagic(v) : barsShort(v));
    const short = (v: PlanView) => Math.max(0, wanted(v) - owned(v, NATURE));
    /** Too few for the platebodies held and the next load. */
    const low = (v: PlanView) => owned(v, NATURE) < Math.min(LOAD + v.inv(IRON_PLATEBODY), wanted(v));
    const topUp = (v: PlanView) =>
        !trained(v) &&
        short(v) > 0 &&
        !justBought(v) &&
        staffPays(v) &&
        stocked(v) &&
        (inStore(v)
            ? v.coins >= COUNTER_COINS
            : between(v) && low(v) && (unseen(v) || owned(v, 'Coins') >= VISIT_COINS));
    /** Platebodies the runes left still alch, on the run back to the rocks: coins and Magic, before any end. */
    const alching = (v: PlanView) => magic && v.inv(IRON_PLATEBODY) > 0 && v.inv(NATURE) > 0;
    // Only between two loads: what is heated is forged first.
    const ends: Record<string, Predicate> = {
        ...(magic && { 'short-shelf': v => shortShelf(v) && between(v) && low(v) && !alching(v) }),
        ...khazard.deadEnds,
        'no-natures': v =>
            !topUp(v) &&
            (khazard.deadEnds!['no-natures']!(v) ||
                (!trained(v) &&
                    between(v) &&
                    v.bank(NATURE) !== undefined &&
                    owned(v, NATURE) < Math.min(WORTH_A_ROUND, wanted(v)) &&
                    !alching(v))),
    };
    return definePlan({
        ...base,
        name,
        description: `Iron at Port Khazard superheated, platebodies at Yanille, Nature runes topped up at the Magic Guild, to ${goal} 99`,
        until: v => trained(v) && between(v) && (v.inv(IRON_PLATEBODY) === 0 || v.inv(NATURE) === 0),
        deadEnds: ends,
        requires: {
            ...Object.fromEntries(
                Object.entries(khazard.requires ?? {}).filter(([why]) => !/^(Mining|Smithing) /.test(why)),
            ),
            ...levelAtLeast('Smithing', 15),
            ...levelAtLeast('Mining', 31),
        },
        phases: [
            phase(wait, { ticks: 1 }, { name: 'dead-end', when: v => Object.values(ends).some(holds => holds(v)) }),
            phase(
                bank,
                { area: yanille, withdraw: [upTo('Coins', 1_000_000)] },
                { name: 'take-coins', when: v => topUp(v) && !inStore(v) && (v.bank('Coins') ?? 0) > 0 },
            ),
            phase(travel, { to: GUILD_STORE, tolerance: 3 }, { name: 'to-store', when: v => topUp(v) && !inStore(v) }),
            // Without it no rune heats anything, so it is paid for before them. Two on the shelf, one back in 1,000 ticks.
            phase(
                shop,
                {
                    npc: 'Magic Store owner',
                    patience: 1_050,
                    buy: [{ item: STAFF, count: 1, maxUnitPrice: STAFF_COINS }],
                },
                { name: 'staff', when: v => topUp(v) && inStore(v) && !ownsStaff(v), onFail: 'continue' },
            ),
            phase(shop, v => ({ npc: 'Magic Store owner', patience: 0, buy: buyEntries(NATURE, short(v)) }), {
                name: 'top-up',
                when: v => topUp(v) && inStore(v) && ownsStaff(v),
                onFail: 'continue',
                obtains: [NATURE],
            }),
            // Too early for the anvil: banked beside it, they are the spares the loop takes one of a load.
            phase(
                bank,
                { area: yanille, deposit: [{ item: 'Iron bar' }] },
                {
                    name: 'bank-bars',
                    when: v => !forges(v) && v.inv('Iron bar') > 0 && v.inv('Iron ore') === 0 && v.z < NEAR_YANILLE,
                },
            ),
            ...khazard.phases
                .filter(p => p.name !== 'dead-end' && !(magic && LEFT_OUT.has(p.name)))
                .map(p => (p.name === 'smith' ? { ...p, when: (v: PlanView) => forges(v) && p.when!(v) } : p))
                // for Magic every platebody is alched on the run back, however few the runes are
                .map(p =>
                    magic && p.name === 'to-mine'
                        ? { ...p, when: (v: PlanView) => v.inv(NATURE) > 0 && !nearSpot(v, ROCKS, 11) }
                        : p,
                ),
        ],
    });
}

export default natureLoop('khazard-fresh', 'Magic');
