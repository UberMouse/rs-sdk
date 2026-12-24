// The shops of the game: the inventories (.inv) that restock, the npcs that own them (`owned_shop` and its price
// params), and the explicit `~openshop(<inv>, buy, sell, haggle, "<title>")` calls (shop/scripts/shop.rs2
// [proc,openshop]) that open one.
import { codeOf, membersCode, params } from '../classify';
import { prettyName } from '../render/names';
import { cmp, packId, push } from '../util';
import { first, last, type Config } from './configs';
import type { Sources } from './read';
import type { Callable, Trigger } from './triggers';

export interface ShopOwner {
    npc: string;
    name: string;
    title: string;
    /**
     * Per mille of an item's value at normal stock: `sell` is what the player pays, `buy` what the player gets. A
     * param of 0 reads as none given.
     */
    sell: number;
    buy: number;
}

export interface Shop {
    /** The inventory's config name. */
    inv: string;
    /** Whether it buys everything (`allstock`), as a general store does. */
    general: boolean;
    stock: { obj: string; quantity: number }[];
    /** In the game's id order: the first one's title and prices are the shop's. */
    owners: ShopOwner[];
}

/** The multipliers of a shop whose owner names none, or of one nothing names a price for. */
export const DEFAULT_PRICES = { sell: 1000, buy: 600 };

/** A shop's title: its first owner's `shop_title`, else its inventory's name. */
export const titleOf = (shop: Pick<Shop, 'inv' | 'owners'>): string =>
    (shop.owners[0]?.title ?? prettyName(shop.inv)).replace(/\.$/, '');

const isShop = (cfg: Config): boolean => last(cfg, 'restock') === 'yes' && last(cfg, 'scope') !== 'temp';

export function readShops({ invs, npcs, packs }: Pick<Sources, 'invs' | 'npcs' | 'packs'>): Shop[] {
    const owners = new Map<string, ShopOwner[]>();
    for (const [npc, cfg] of npcs) {
        const p = params(cfg);
        const inv = p.get('owned_shop');
        if (inv === undefined) continue;
        push(owners, inv, {
            npc,
            name: last(cfg, 'name') ?? '',
            title: p.get('shop_title') || prettyName(inv),
            sell: Number(p.get('shop_sell_multiplier')) || DEFAULT_PRICES.sell,
            buy: Number(p.get('shop_buy_multiplier')) || DEFAULT_PRICES.buy,
        });
    }
    const id = (o: ShopOwner) => packId(packs.npc.id, o.npc);
    return [...invs].flatMap(([inv, cfg]) => {
        const stock = Object.entries(cfg)
            .filter(([key]) => /^stock\d+$/.test(key))
            .map(([, [line]]) => line!.split(','))
            .map(([obj, quantity]) => ({ obj: obj!, quantity: Number(quantity) }));
        if (!stock.length || !isShop(cfg)) return [];
        const own = (owners.get(inv) ?? []).sort((a, b) => cmp(id(a), id(b)));
        return [{ inv, general: first(cfg, 'allstock') === 'yes', stock, owners: own }];
    });
}

const OPENSHOP = /~openshop\(\s*([a-z0-9_]+)\s*,/g;
// The call's next three args, `int $shop_buy, int $shop_sell, int $shop_haggle` (shop.rs2:3), as integer literals.
const OPENSHOP_PRICES = /^~openshop\(\s*[a-z0-9_]+\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,/;

/** One explicit ~openshop call: `<file>:<line>` under server/content/scripts, and its multipliers when literals. */
export interface OpenshopCall {
    at: string;
    prices?: { sell: number; buy: number; haggle: number };
}

/** A script body without its `//` comments, so a commented-out call is no call. */
const uncommented = (body: string): string =>
    body
        .split('\n')
        .map(line => line.replace(/\/\/.*/, ''))
        .join('\n');

/** The ~openshop calls in a script body whose header is `line` of `file`, by the inv each opens. */
export function openshopCalls(file: string, line: number, body: string): { inv: string; call: OpenshopCall }[] {
    const text = uncommented(body);
    return [...text.matchAll(OPENSHOP)].map(m => {
        const at = `${file}:${line + text.slice(0, m.index).split('\n').length - 1}`;
        const p = text.slice(m.index).match(OPENSHOP_PRICES);
        // shop.rs2:5-6: %shop_buy prices what the shop buys (adjusted_item_cost_selling, :152), %shop_sell what it sells (:141).
        return { inv: m[1]!, call: p ? { at, prices: { buy: +p[1]!, sell: +p[2]!, haggle: +p[3]! } } : { at } };
    });
}

const invsIn = (code: string): string[] => [...code.matchAll(OPENSHOP)].map(m => m[1]!);

/** Who opens an inventory by an explicit ~openshop call. */
export interface Openers {
    /** The names of the script files that make the call. */
    files: Set<string>;
    /** The npcs whose own op trigger reaches the call. */
    npcs: Set<string>;
    /** Whether some call is on a branch a members world runs (classify.ts membersCode). */
    members: boolean;
    /** Every call, wherever it is reached from. */
    calls: OpenshopCall[];
}

/**
 * Who opens each inventory by an explicit ~openshop call, an npc's op trigger through the procs and labels it calls
 * (`~name`, `@name`, `jump(name)`). A label reached only as a dialogue choice's argument is not followed (classify.ts
 * binds those).
 */
export function readOpeners(callables: readonly Callable[], triggers: readonly Trigger[]): Map<string, Openers> {
    const openers = new Map<string, Openers>();
    const opener = (inv: string): Openers => {
        let o = openers.get(inv);
        if (!o) openers.set(inv, (o = { files: new Set(), npcs: new Set(), members: false, calls: [] }));
        return o;
    };
    for (const s of [...callables, ...triggers]) {
        for (const { inv, call } of openshopCalls(s.file, s.line, s.body)) {
            opener(inv).files.add(s.file.split('/').at(-1)!);
            opener(inv).calls.push(call);
        }
        for (const inv of invsIn(membersCode(codeOf(s.body)))) opener(inv).members = true;
    }
    const bodyOf = new Map(callables.map(c => [c.call, uncommented(c.body)]));
    for (const t of triggers) {
        if (t.on !== 'npc' || t.category) continue;
        const bodies = [uncommented(t.body)];
        const seen = new Set<string>();
        for (const code of bodies) {
            for (const inv of invsIn(code)) opener(inv).npcs.add(t.target);
            for (const m of code.matchAll(/[@~][a-z0-9_]+|\bjump\(([a-z0-9_]+)\)/g)) {
                const call = m[1] ? `@${m[1]}` : m[0];
                const body = bodyOf.get(call);
                if (body === undefined || seen.has(call)) continue;
                seen.add(call);
                bodies.push(body);
            }
        }
    }
    return openers;
}
