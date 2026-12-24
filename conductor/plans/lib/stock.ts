// A plan that buys what the bank is short of from default shop stock and banks it: each item from its own shop, the
// coins from the bank. A count already banked is never bought again.
import { definePlan, type PlanView, type Predicate } from '@conductor/lib/plan';
import { bareLine } from '@conductor/lib/shops';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { place } from '@conductor/lib/places';
import { bankAt, upTo, walk } from '@conductor/plans/lib/phases';
import { owned } from '@conductor/plans/lib/ironman';
import { shopping } from '@conductor/plans/lib/shelves';

export interface Want {
    item: string;
    /** How many to end holding in the bank. */
    count: (v: PlanView) => number;
    npc: string;
    at: { x: number; z: number; level?: number };
    /** The shop's stock: the most one visit asks for. */
    stock: number;
    /** Coins a unit is budgeted at, above the shop's price. */
    price: number;
    stackable?: boolean;
    /** Fewer than this are waited for at an empty shelf (the shop task's patience); default no wait: what is there will do. */
    least?: number;
    /** With this many a shelf others ran short is left at that: no way to another shop for the rest. */
    enough?: number;
    /** Done without where the coins do not reach one; without this the plan fails for want of them. */
    asCoinsReach?: true;
    /** A ground tile to walk by first, for a shop upstairs that a walk from far off does not find. */
    via?: { x: number; z: number };
}

/** The teleport runes, bought or not, stay with the bot, whose next walk may cast them: in the pack they are where they belong. */
const KEEP = ['Coins', ...TELEPORT_KIT];

/** Ends of a failed purchase that say how the shelf is, which another visit would find the same. */
const SHELF_CODES: ReadonlySet<string> = new Set(['sold-out', 'unstocked', 'overstocked']);

const known = (v: PlanView) => v.bank('Coins') !== undefined;

export function stockPlan(
    name: string,
    description: string,
    wants: Want[],
    // Named, so a bank phase walks there: the shops can be far from any bank (Shantay's pass is).
    area = place('bank:ardougne-south-bank').area(3),
) {
    const short = (v: PlanView, w: Want) => Math.max(0, w.count(v) - owned(v, w.item));
    const allOwned = (v: PlanView) => wants.every(w => short(v, w) === 0);
    const buyName = (w: Want) => `buy-${w.item.toLowerCase().replaceAll(' ', '-')}`;
    const emptyName = (w: Want) => `${buyName(w)}-empty`;
    const tooDear = (v: PlanView, w: Want) => w.asCoinsReach === true && v.coins + (v.bank('Coins') ?? 0) < w.price;
    // As many visits to the shelf as a full one takes: past them a shop that sold short (others buy there too) is done with,
    // and one empty shelf is enough. A run that failed for another reason (no way there, no shopkeeper) was no visit: it is
    // made again, three times at most.
    const spent = (v: PlanView, w: Want) =>
        v.count(emptyName(w)) > 0 ||
        (v.count(bareLine(w.npc, w.item, w.at)) > 0 && owned(v, w.item) >= (w.enough ?? Infinity)) ||
        v.count(buyName(w)) >= Math.ceil(w.count(v) / Math.min(w.stock, w.stackable ? Infinity : 14));
    const settled = (v: PlanView) => wants.every(w => short(v, w) === 0 || spent(v, w) || tooDear(v, w));
    const budget = (v: PlanView) => wants.reduce((n, w) => n + short(v, w) * w.price, 100);
    const holding = (v: PlanView) => wants.some(w => !KEEP.includes(w.item) && v.inv(w.item) > 0);
    const met: Predicate = v => known(v) && settled(v) && !holding(v);
    const stash = (v: PlanView) => holding(v) && (settled(v) || v.free === 0);
    const needCoins = (v: PlanView) => v.coins < budget(v) && (v.bank('Coins') ?? 0) > 0;
    const buys = (v: PlanView, w: Want) =>
        known(v) &&
        !stash(v) &&
        !needCoins(v) &&
        short(v, w) > 0 &&
        !spent(v, w) &&
        !tooDear(v, w) &&
        (w.stackable === true ? v.free > 0 || v.inv(w.item) > 0 : v.free > 0);
    return definePlan({
        name,
        description,
        until: met,
        progress: v => wants.map(w => owned(v, w.item)).join('|'),
        phases: [
            // a bank known from the start (a route's record) still opens when the pack holds what the purchases need room for
            bankAt(
                'open',
                area,
                { keep: KEEP },
                v => !known(v) || (v.runs('open') === 0 && v.state.inventory.some(i => !KEEP.includes(i.name))),
            ),
            bankAt('stash', area, { keep: KEEP }, stash),
            bankAt('coins', area, { keep: KEEP, take: [upTo('Coins', 1_000_000)] }, v => {
                return known(v) && !allOwned(v) && needCoins(v);
            }),
            ...wants.flatMap(w => {
                const { x, z, level } = w.at;
                const there = (v: PlanView) => v.within({ x, z, level, radius: 6 });
                const buy = shopping(
                    (v: PlanView) => ({
                        npc: w.npc,
                        ...(level ? {} : { at: { x, z } }),
                        buy: [
                            {
                                item: w.item,
                                count: Math.max(1, Math.min(short(v, w), w.stock, w.stackable ? Infinity : v.free)),
                                // never 0: a purchase the server ignored would end `done` with nothing
                                minCount: Math.min(w.least ?? 1, Math.max(1, short(v, w))),
                            },
                        ],
                        ...(w.least === undefined && { patience: 0 }),
                    }),
                    {
                        name: buyName(w),
                        when: v => buys(v, w) && (!level || there(v)),
                        counts: r => {
                            if (r.status === 'done') return [buyName(w)];
                            return SHELF_CODES.has(r.code ?? '') ? [emptyName(w)] : [];
                        },
                        onFail: 'retry',
                        maxFails: 3,
                    },
                );
                // The shop task walks on the ground floor only: a shop upstairs is walked to first.
                return level
                    ? [
                          walk(
                              `to-${w.npc.toLowerCase().replaceAll(' ', '-')}-${w.item.toLowerCase().replaceAll(' ', '-')}`,
                              { x, z, level },
                              v => buys(v, w) && !there(v),
                              { onFail: 'retry', maxFails: 2 },
                              w.via && { waypoints: [w.via] },
                          ),
                          buy,
                      ]
                    : [buy];
            }),
        ],
    });
}
