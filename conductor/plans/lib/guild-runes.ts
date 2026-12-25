// Runes from the Magic Guild store in Yanille (default stock), topped up to what is still wanted: a count held or banked
// is never bought again. Each unit under full stock lifts the price by 1% of base, and the store restocks a Law or Nature
// rune in 300 ticks (an elemental one in 18), so a caller spreads a big purchase over visits far apart (conductor/docs/route-joint.md).
import type { ItemSpec } from '@conductor/lib/intents';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { costAt } from '@conductor/lib/shop-stock';
import { upTo } from '@conductor/plans/lib/phases';
import { spendable } from '@conductor/lib/purse';
import { buyEntries, EMPTY_SHELF, GUILD_STORE, owned, runePrice } from '@conductor/plans/lib/ironman';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const yanilleBank = { ...place('bank:yanille-bank').area(3), level: 0 };

export type Runes = Record<string, (v: PlanView) => number>;

export const runesShort = (v: PlanView, wants: Runes) =>
    Object.entries(wants).map(([item, count]) => ({ item, count: Math.max(0, count(v) - owned(v, item)) }));
export const runesMet = (v: PlanView, wants: Runes) => runesShort(v, wants).every(r => r.count === 0);

const inStore = (v: PlanView) => v.within({ ...GUILD_STORE, radius: 6 });

/** A rune's cost in the objs (server/content skill_magic/configs/runes.obj). */
export const RUNE_COST = {
    'Nature rune': 20,
    'Law rune': 40,
    'Water rune': 4,
    'Air rune': 4,
    'Fire rune': 4,
    'Earth rune': 4,
} satisfies Record<string, number>;
const costOf = (item: string): number => RUNE_COST[item as keyof typeof RUNE_COST];
/**
 * Coins for what `wants` is short of. Each unit sold under full stock adds 1% of base, to six times base, and a visit
 * starts from a full store: by the next one the runes of the last have restocked. In the store, what is already held
 * counts as just bought (a restart in the middle of the buy).
 */
export const runesCost = (v: PlanView, wants: Runes) =>
    runesShort(v, wants).reduce((sum, { item, count }) => {
        const sold = inStore(v) ? wants[item]!(v) - count : 0;
        for (let n = 0; n < count; n++) sum += runePrice(costOf(item), sold + n);
        return sum;
    }, 0);

/** The same at a shelf others have emptied: what a leg states that may not come away without them (`Leg.coins`). */
export const runesCostEmpty = (v: PlanView, wants: Runes) =>
    runesShort(v, wants).reduce((sum, { item, count }) => sum + EMPTY_SHELF * costOf(item) * count, 0);

const known = (v: PlanView) => v.bank('Coins') !== undefined;
/** The store has been bought from once: what it was short of is left for a later visit. */
const visited = (v: PlanView) => v.runs('buy') > 0;

interface VisitOptions {
    /** Coins left alone beside what the later legs state as theirs (`PlanView.purse`): of a leg that would go on with fewer. */
    keep?: (v: PlanView) => number;
    /** Bought last: `count` more of `item` are of use. Nothing outside a route. */
    more?: {
        item: string;
        count: (v: PlanView) => number;
        /** With the coins the legs up to the next that earns do not state, not only those no later leg may take. */
        early?: true;
        /** Left alone beside those, when buying these: coins the leg itself still needs for what this visit did not get. */
        keep?: (v: PlanView) => number;
        /** What was bought is banked: no leg that follows at once uses it, and a death would lose the stack. */
        stow?: true;
    };
    /** What stays in the pack besides the Coins and the runes bought: the next leg's kit. */
    stays?: readonly Exclude<ItemSpec, RegExp>[];
}

const TITLE = 'Magic Guild Store';
/** The phase that buys `VisitOptions.more`: only in a plan that has some. */
const MORE = 'buy-more';
/** Fewer than this are not worth opening the store again for. */
const LEAST_MORE = 3;
/** How many of `more` the coins that nobody else needs pay for, at the shelf as the visit's own purchase left it. */
function moreToBuy(v: PlanView, more: NonNullable<VisitOptions['more']>, kept: number): number {
    const shelf = v.shelf(TITLE, more.item)?.count ?? 0;
    if (v.purse.others === undefined || shelf === 0) return 0;
    const left = (more.early ? kept : Math.max(v.purse.others, v.purse.keep)) + (more.keep?.(v) ?? 0);
    const coins = Math.min(v.coins, owned(v, 'Coins') - left);
    let n = 0;
    let over = Math.min(shelf, Math.max(0, more.count(v))) + 1;
    while (over - n > 1) {
        const mid = Math.floor((n + over) / 2);
        if (costAt(TITLE, more.item, mid, shelf) <= coins) n = mid;
        else over = mid;
    }
    return n < LEAST_MORE ? 0 : n;
}

/** `wants` in the order they are bought: with few coins or a dear shelf the last get what is left. */
export function guildRunes(name: string, description: string, wants: Runes, o: VisitOptions = {}) {
    const kept = (v: PlanView) => v.purse.keep + (o.keep?.(v) ?? 0);
    /** Coins still banked are all taken into the pack, but what later legs need: the store's price climbs as it sells, so no sum is exact. */
    const coinsBanked = (v: PlanView) => (v.bank('Coins') ?? 0) > kept(v);
    /** Coins the pack holds of what later legs need. */
    const keptHeld = (v: PlanView) => v.coins - spendable(v, kept(v));
    /** The visit's own runes come first. A purchase just made is not counted as a run yet when `until` is asked. */
    // A restart between the buy and the stow counts no buy: with the coins spent there is nothing left to buy with, once
    // bank-coins has banked what the pack held.
    const spent = (v: PlanView) => !!o.more?.stow && v.runs('bank-coins') > 0 && v.coins === 0 && !coinsBanked(v);
    const bought = (v: PlanView) => runesMet(v, wants) || visited(v) || spent(v);
    const moreDue = (v: PlanView) =>
        o.more !== undefined && inStore(v) && bought(v) && v.runs(MORE) === 0 && moreToBuy(v, o.more, kept(v)) > 0;
    const toStow = (v: PlanView) => (o.more?.stow ? v.inv(o.more.item) : 0);
    return definePlan({
        name,
        description,
        requires: { 'Magic 66+ (the Guild door)': v => v.level('Magic') >= 66 },
        progress: v => `${v.coins}|${Object.keys(wants).map(r => owned(v, r))}${o.more?.stow ? `|${toStow(v)}` : ''}`,
        until: v => known(v) && bought(v) && !moreDue(v) && toStow(v) === 0,
        phases: [
            ...(o.more
                ? [
                      phase(
                          shop,
                          (v: PlanView) => ({
                              npc: 'Magic Store owner',
                              buy: buyEntries(o.more!.item, moreToBuy(v, o.more!, kept(v))),
                              patience: 0,
                          }),
                          { name: MORE, when: moreDue, onFail: 'continue' },
                      ),
                  ]
                : []),
            // before bank-coins, which would else take it along with whatever else it banks
            ...(o.more?.stow
                ? [
                      phase(
                          bank,
                          { area: yanilleBank, depositAllExcept: ['Coins', ...Object.keys(wants), ...(o.stays ?? [])] },
                          { name: 'stow', when: v => bought(v) && !moreDue(v) && toStow(v) > 0 },
                      ),
                  ]
                : []),
            phase(
                bank,
                (v: PlanView) => ({
                    area: yanilleBank,
                    depositAllExcept: ['Coins', ...Object.keys(wants), ...(o.stays ?? [])],
                    ...(keptHeld(v) > 0 && { deposit: [{ item: 'Coins', count: keptHeld(v) }] }),
                    ...((v.bank('Coins') === undefined || coinsBanked(v)) && {
                        withdraw: [upTo('Coins', Math.max(1, (v.bank('Coins') ?? 2_000_000) - kept(v)))],
                    }),
                }),
                {
                    name: 'bank-coins',
                    // a bank known from the start (a route's record) still opens to clear the pack of anything but the trip's
                    when: v =>
                        !known(v) ||
                        coinsBanked(v) ||
                        keptHeld(v) > 0 ||
                        (v.runs('bank-coins') === 0 &&
                            v.state.inventory.some(i => i.name !== 'Coins' && !(i.name in wants))),
                },
            ),
            phase(
                shop,
                (v: PlanView) => ({
                    npc: 'Magic Store owner',
                    buy: runesShort(v, wants).flatMap(({ item, count }) => buyEntries(item, count)),
                }),
                { name: 'buy', when: v => inStore(v) && v.coins > 0 && !runesMet(v, wants) },
            ),
            phase(travel, { to: GUILD_STORE, tolerance: 3 }, { name: 'to-store', when: v => !inStore(v) }),
        ],
    });
}
