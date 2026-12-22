// Runes from the Magic Guild store in Yanille (default stock), topped up to what is still wanted: a count held or banked
// is never bought again. Each unit under full stock lifts the price by 1% of base, and the store restocks one rune in 300
// ticks, so a caller spreads a big purchase over visits far apart (conductor/docs/route-joint.md).
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, upTo } from '@conductor/plans/lib/phases';
import { owned } from '@conductor/plans/lib/ironman';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

/** One buy entry: a buy call has a 150-tick deadline. */
const ENTRY = 200;
const store = { x: 2595, z: 3088, level: 1 };
const yanilleBank = { ...place('bank:yanille-bank').area(3), level: 0 };

export type Runes = Record<string, (v: PlanView) => number>;

export const runesShort = (v: PlanView, wants: Runes) =>
    Object.entries(wants).map(([item, count]) => ({ item, count: Math.max(0, count(v) - owned(v, item)) }));
const BASE_PRICE: Record<string, number> = { 'Law rune': 40, 'Nature rune': 20 };
const ELEMENTAL_PRICE = 4;
/**
 * What the runes still short cost, estimated: as if every one owned had just been bought from a full store, each lifting
 * the price by 1% of base. Stock still down from runes since spent costs more; the buy then ends the plan short.
 */
export const runesCost = (v: PlanView, wants: Runes) =>
    runesShort(v, wants).reduce((sum, { item, count }) => {
        const all = count === 0 ? 0 : wants[item]!(v);
        const lifted = 0.005 * (all ** 2 - (all - count) ** 2);
        return sum + (BASE_PRICE[item] ?? ELEMENTAL_PRICE) * (count + lifted);
    }, 0);
export const runesMet = (v: PlanView, wants: Runes) => runesShort(v, wants).every(r => r.count === 0);

const known = (v: PlanView) => v.bank('Coins') !== undefined;
/** Coins still banked are all taken into the pack: the store's price climbs as it sells, so no sum is exact. */
const coinsBanked = (v: PlanView) => (v.bank('Coins') ?? 0) > 0;

export function guildRunes(name: string, description: string, wants: Runes) {
    const inStore = (v: PlanView) => v.within({ ...store, radius: 6 });
    return definePlan({
        name,
        description,
        requires: { 'Magic 66+ (the Guild door)': v => v.level('Magic') >= 66 },
        progress: v => `${v.coins}|${Object.keys(wants).map(r => owned(v, r))}`,
        until: v => known(v) && runesMet(v, wants),
        phases: [
            bankAt(
                'bank-coins',
                yanilleBank,
                { keep: ['Coins', ...Object.keys(wants)], take: [upTo('Coins', 2_000_000)] },
                // a bank known from the start (a route's record) still opens to clear the pack of anything but the trip's
                v =>
                    !known(v) ||
                    coinsBanked(v) ||
                    (v.runs('bank-coins') === 0 &&
                        v.state.inventory.some(i => i.name !== 'Coins' && !(i.name in wants))),
            ),
            phase(
                shop,
                (v: PlanView) => ({
                    npc: 'Magic Store owner',
                    buy: runesShort(v, wants).flatMap(({ item, count }) =>
                        Array.from({ length: Math.ceil(count / ENTRY) }, (_, i) => ({
                            item,
                            count: Math.min(ENTRY, count - i * ENTRY),
                        })),
                    ),
                }),
                { name: 'buy', when: v => inStore(v) && v.coins > 0 && !runesMet(v, wants) },
            ),
            phase(travel, { to: store, tolerance: 3 }, { name: 'to-store', when: v => !inStore(v) }),
        ],
    });
}
