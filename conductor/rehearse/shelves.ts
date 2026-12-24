// The shelves of the rehearsal's shops, as other players leave them: a line full and coming back at the shop's own rate,
// empty for good, or with one unit back now and then. Stock, refill and prices are the game's (lib/shop-stock.ts), so the
// real shop task plays its visits at them: its waits, its price limits and what it says is sold out. The guard on what an
// Iron Man may save is not in play: no shelf here is ever over its own stock.
import type { ShopState } from '../../sdk/types';
import { configName } from '../lib/packs';
import type { ShelfLack } from '../lib/restock';
import { orderCost, type Prices, shopLayouts } from '../lib/shop-stock';
import { npcName, npcs, objName, objs } from './data';

/** `full`: nobody else buys. `empty`: each unit is bought in the tick it comes back. `trickle`: OTHERS_TAKE, from an empty shelf on, and no more than a visit's leavings lie there. */
export const SHELVES = ['full', 'empty', 'trickle'] as const;
export type ShelfKind = (typeof SHELVES)[number];
/** One unit in so many is left by the others: they took 95% of what came back at Betty's (public server, 2026-12-23, five visits). */
export const OTHERS_TAKE = 20;

/** Which lines are so: of one shopkeeper, of one item, of both, or every line. Names as the game shows them, a shopkeeper's also as his config's: many are a "Shop keeper". */
export interface ShelfRule {
    kind: ShelfKind;
    npc?: string;
    item?: string;
}

/** `empty`, `empty:Vial` or `trickle:Jatix/Vial`; throws for another text, and for a shopkeeper or an item no shop has. */
export function shelfRule(text: string): ShelfRule {
    const [, kind, npc, item] = /^(\w+)(?::(?:([^/]+)\/)?(.+))?$/.exec(text.trim()) ?? [];
    if (!SHELVES.includes(kind as ShelfKind))
        throw new Error(`bad shelf "${text}": ${SHELVES.join(', ')}, then :<item> or :<shopkeeper>/<item>`);
    const all = item === '*';
    if (item && !all && !known(stocked(), item)) throw new Error(`no shop stocks "${item}"`);
    if (npc && !npcs.has(npc) && !known([...npcs.keys()].map(npcName), npc))
        throw new Error(`nobody is called "${npc}"`);
    return { kind: kind as ShelfKind, ...(npc && { npc }), ...(item && !all && { item }) };
}
const same = (a: string | undefined, b: string) => a === undefined || a.toLowerCase() === b.toLowerCase();
const known = (names: Iterable<string>, name: string) => [...names].some(n => same(name, n));
const lineName = (id: number) => objName(configName('obj', id) ?? '');
const stocked = () => new Set(shopLayouts().flatMap(l => l.stock.map(s => lineName(s.id))));

interface Line {
    id: number;
    obj: string;
    cost: number;
    base: number;
    /** The most that lies there between two visits. */
    most: number;
    /** Ticks for one unit; 0: none comes back. */
    each: number;
    kind: ShelfKind;
    count: number;
    /** Game time `count` was right at. */
    at: number;
}
interface Counter {
    title: string;
    prices: Prices;
    lines: Line[];
}

export class Shelves {
    private readonly counters = new Map<string, Counter | null>();
    /** A later rule stands above an earlier one. */
    constructor(private readonly rules: readonly ShelfRule[]) {}

    /**
     * The counter of the npc `keeper` (its config), under `option` where he keeps two; `wants` tells the shop of one whom a
     * script opens it for. Null when he keeps none.
     */
    private counter(keeper: string, option: string, wants: readonly string[]): Counter | null {
        const key = `${keeper} ${option}`;
        const had = this.counters.get(key);
        if (had !== undefined) return had;
        const params = npcs.get(keeper)?.param ?? [];
        const owned = params.flatMap(p => (p.startsWith('owned_shop,') ? [p.slice(11)] : []));
        const has = (l: ReturnType<typeof shopLayouts>[number]) =>
            wants.every(w => l.stock.some(s => lineName(s.id).toLowerCase() === w.toLowerCase()));
        const layout = shopLayouts().find(l => owned.includes(l.name)) ?? shopLayouts().find(has);
        const [opened] = layout ? [...layout.titles] : [];
        const counter = opened
            ? {
                  title: opened[0],
                  prices: opened[1][0]!,
                  lines: layout!.stock.map(s => this.line(keeper, s)),
              }
            : null;
        this.counters.set(key, counter);
        return counter;
    }
    private line(keeper: string, { id, count, rate }: { id: number; count: number; rate: number }): Line {
        const obj = configName('obj', id) ?? '';
        const kind =
            this.rules.findLast(r => (r.npc === keeper || same(r.npc, npcName(keeper))) && same(r.item, objName(obj)))
                ?.kind ?? 'full';
        const each = kind === 'trickle' ? rate * OTHERS_TAKE : rate;
        const cost = Math.max(1, Number(objs.get(obj)?.cost?.[0] ?? 1));
        const most = kind === 'trickle' ? Math.max(1, Math.floor(count / OTHERS_TAKE)) : count;
        return { id, obj, cost, base: count, most, each, kind, count: kind === 'full' ? count : 0, at: 0 };
    }
    /** Brings the counts up to game time `now`. */
    private refill(c: Counter, now: number): void {
        for (const l of c.lines) {
            if (l.kind !== 'empty' && l.each > 0)
                l.count = Math.min(l.most, l.count + Math.floor(now / l.each) - Math.floor(l.at / l.each));
            l.at = now;
        }
    }

    /** The open shop as the client shows it: the price is the full shelf's, whatever is left on it. */
    shows(keeper: string, option: string, wants: readonly string[], now: number): ShopState | null {
        const c = this.counter(keeper, option, wants);
        if (!c) return null;
        this.refill(c, now);
        return {
            isOpen: true,
            title: c.title,
            shopItems: c.lines.map((l, slot) => ({
                slot,
                id: l.id,
                name: lineName(l.id),
                count: l.count,
                baseCost: l.cost,
                buyPrice: orderCost({ count: l.base, baseCost: l.cost }, l.base, 1, c.prices),
                sellPrice: 0,
            })),
            playerItems: [],
        };
    }

    /** What the shop task says of a line it found empty. */
    lack(keeper: string, item: string): ShelfLack | null {
        const line = this.counter(keeper, 'Trade', [item])?.lines.find(l => same(objName(l.obj), item));
        return line?.each ? { shop: npcName(keeper), item, short: 1, each: line.each } : null;
    }

    /** Sells up to `amount` from a slot, as far as the shelf, the coins and the pack's room go; what went over the counter. */
    sell(
        keeper: string,
        option: string,
        slot: number,
        { amount, coins, room, now }: { amount: number; coins: number; room: number; now: number },
    ): { obj: string; sold: number; paid: number; refused: string | null } {
        const c = this.counters.get(`${keeper} ${option}`);
        const line = c?.lines[slot];
        if (!c || !line) throw new Error(`no slot ${slot} in the shop of ${keeper}`);
        this.refill(c, now);
        let sold = 0;
        let paid = 0;
        for (; sold < amount; sold++) {
            if (line.count <= 0) return { obj: line.obj, sold, paid, refused: 'The shop has run out of stock.' };
            const price = orderCost({ count: line.count, baseCost: line.cost }, line.base, 1, c.prices);
            if (coins - paid < price) return { obj: line.obj, sold, paid, refused: "You don't have enough coins." };
            if (sold >= room) return { obj: line.obj, sold, paid, refused: "You don't have enough inventory space." };
            paid += price;
            line.count--;
        }
        return { obj: line.obj, sold, paid, refused: null };
    }
}
