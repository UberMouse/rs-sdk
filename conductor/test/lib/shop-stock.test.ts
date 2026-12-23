import { describe, expect, test } from 'bun:test';
import type { ShopItem } from '../../../sdk/types';
import { readConfigs } from '../../../wiki/world/sources/configs';
import { readScripts } from '../../../wiki/world/sources/triggers';
import { configId } from '../../lib/packs';
import { resetShopLedger, serverSum } from '../../lib/shop-ledger';
import {
    buyRefusal,
    defaultStock,
    orderCost,
    shopAdvantage,
    shopLayouts,
    shopPrices,
    surplusTicks,
} from '../../lib/shop-stock';
import { SLAYER_GEAR } from '../../lib/slayer/spots';
import { KIT_SHOPS } from '../../lib/plan/kit-shops';
import { AXE_COINS } from '../../plans/fm-wc-99';
import { MELEE_WEAPON } from '../../plans/lib/ironman';

const VIAL = 229;
const NEWT = 221;
const HAMMER = 2347;
const PRICES = { buyMultiplier: 600, sellMultiplier: 1000, haggle: 10 };

const line = (slot: number, i: Partial<ShopItem>): ShopItem => ({
    slot,
    id: 0,
    name: `item ${i.id}`,
    count: 1,
    baseCost: 100,
    buyPrice: 100,
    sellPrice: 60,
    ...i,
});
/** The shop `name` as it opens, with some counts changed and `sold` by players behind its own lines. */
function open(name: string, counts: Record<number, number> = {}, sold: Partial<ShopItem>[] = []) {
    const layout = shopLayouts().find(l => l.name === name)!;
    const own = layout.stock.map((s, slot) => line(slot, { id: s.id, count: counts[s.id] ?? s.count }));
    const shopItems = [...own, ...sold.map((s, n) => line(own.length + n, s))];
    return { isOpen: true, title: [...layout.titles.keys()][0]!, shopItems, playerItems: [], shopConfig: PRICES };
}
const lineOf = (shop: ReturnType<typeof open>, id: number) => shop.shopItems.find(i => i.id === id)!;
const refuse = (shop: ReturnType<typeof open>, id: number, amount = 1) =>
    buyRefusal(shop, lineOf(shop, id), amount, true)?.reason ?? null;

describe('defaultStock', () => {
    test('every shop of the game is known by its layout and title, whatever players sold to it', () => {
        expect(shopLayouts().length).toBeGreaterThan(100);
        for (const { name, stock } of shopLayouts()) {
            if (name === 'regicide_general_shop_2') continue;
            const found = defaultStock(open(name, {}, [{ id: 1, count: 3 }]));
            expect({ name, stock: [...found!] }).toEqual({ name, stock: stock.map(s => [s.id, s.count]) });
        }
    });

    test('three shops with one layout: the title tells them apart, else the lowest count holds', () => {
        const jatix = open('herbloreshop');
        expect(defaultStock(jatix)!.get(VIAL)).toBe(800);
        expect(defaultStock({ ...jatix, title: 'Frincos Fabulous Herb Store.' })!.get(VIAL)).toBe(50);
        expect(defaultStock({ ...jatix, title: '' })!.get(VIAL)).toBe(50);
    });
});

test('what players sold to a shop does not make it the longer one of the same start: the title says which it is', () => {
    const [short, long] = shopLayouts()
        .flatMap(a => shopLayouts().map(b => [a, b] as const))
        .find(
            ([a, b]) =>
                b.stock.length > a.stock.length &&
                a.stock.every((s, i) => b.stock[i]!.id === s.id) &&
                b.stock.at(-1)!.count > 0 &&
                ![...a.titles.keys()].some(t => b.titles.has(t)),
        )!;
    const extra = long.stock.slice(short.stock.length);
    const sold = open(short.name, {}, extra);
    expect(defaultStock(sold)!.has(extra.at(-1)!.id)).toBe(false);
    expect(refuse(sold, extra.at(-1)!.id)).toBe('unstocked');
});

test('two stocks under one title: the smaller holds, as what a player sold may make up the larger', () => {
    const DRAGON_HALBERD = 3204;
    const before = open('regicide_general_shop', {}, [{ id: DRAGON_HALBERD, count: 1 }]);
    expect(refuse({ ...before, title: "Quartermaster's Stores" }, DRAGON_HALBERD)).toBe('unstocked');
    // a free world's shop is none of them: Rommik's sickle mould is his own
    const rommik = open('craftingshop');
    expect(refuse(rommik, rommik.shopItems.at(-1)!.id)).toBeNull();
});

describe('buyRefusal', () => {
    test("the shop's own stock is bought, down to the last", () => {
        const shop = open('herbloreshop');
        expect(refuse(shop, VIAL, 800)).toBeNull();
        expect(refuse(open('herbloreshop', { [VIAL]: 3 }), VIAL, 3)).toBeNull();
    });

    test('what a player sold to it is not, nor what it lists with none of its own', () => {
        expect(refuse(open('herbloreshop', {}, [{ id: HAMMER, count: 5 }]), HAMMER)).toBe('unstocked');
        const none = shopLayouts().find(l => l.stock.some(s => s.count === 0) && l.stock[0]!.count > 0)!;
        const id = none.stock.find(s => s.count === 0)!.id;
        expect(refuse(open(none.name, { [id]: 4 }), id)).toBe('unstocked');
    });

    test('a shelf over its own stock: refused once the units cost a tenth less than normal', () => {
        // 30 a thousand less for each one over: four over is the first at nine tenths
        expect(refuse(open('herbloreshop', { [NEWT]: 803 }), NEWT, 10)).toBeNull();
        expect(refuse(open('herbloreshop', { [NEWT]: 804 }), NEWT, 1)).toBe('overstocked');
    });

    test('an order may gain a few coins, until half of what a life allows is gone', () => {
        const shop = open('herbloreshop', { [VIAL]: 801 });
        const twoCoins = { ...shop.shopItems.find(i => i.id === VIAL)!, baseCost: 2 };
        expect(buyRefusal(shop, twoCoins, 1)).toBeNull();
        serverSum(500);
        try {
            expect(buyRefusal(shop, twoCoins, 1)?.reason).toBe('overstocked');
            resetShopLedger();
            // 4 over saves 12 coins, 5 over 15
            const over = (count: number, n: number) => refuse(open('herbloreshop', { [NEWT]: count }), NEWT, n);
            serverSum(0);
            expect([over(804, 1), over(805, 2)]).toEqual([null, 'overstocked']);
            serverSum(null);
            expect(over(804, 1)).toBe('overstocked');
        } finally {
            resetShopLedger();
        }
    });

    test('without prices to work it out from, any shelf over its stock is refused', () => {
        const { shopConfig: _, ...shop } = open('herbloreshop', { [NEWT]: 801 });
        expect(
            buyRefusal(
                shop,
                shop.shopItems.find(i => i.id === NEWT)!,
                1,
            )?.reason,
        ).toBe('overstocked');
    });

    test('a shop no config fits: let through, but not by the live driver', () => {
        const shop = { ...open('herbloreshop'), shopItems: [lineOf(open('herbloreshop'), NEWT)] };
        expect(buyRefusal(shop, shop.shopItems[0]!, 1)).toBeNull();
        expect(buyRefusal(shop, shop.shopItems[0]!, 1, true)?.reason).toBe('unstocked');
    });
});

/** The gain on `amount` units of a shelf of `count` whose own stock is 100. */
const at = (count: number, amount: number, baseCost = 100) => shopAdvantage({ count, baseCost }, 100, amount, PRICES);

describe('shopAdvantage', () => {
    test('counts as the server does: whole coins, units at nine tenths or less, only those over the stock', () => {
        expect(at(100, 50)).toBe(0);
        expect(at(111, 1)).toBe(11);
        expect(at(111, 5)).toBe(11 + 10);
        // a 2-coin item rounds down to 1 at the first one over
        expect(at(150, 100, 2)).toBe(50);
        expect(at(150, 100, 1)).toBe(0);
    });
});

const wait = (shop: ReturnType<typeof open>, id: number, amount = 1) =>
    surplusTicks(shop, lineOf(shop, id), amount, 300);

describe('surplusTicks', () => {
    test("the units that have to go, at the item's own rate", () => {
        // an Eye of newt goes every 20 ticks, a Vial every 100; from three over one unit costs over nine tenths again
        expect(wait(open('herbloreshop', { [NEWT]: 804 }), NEWT)).toBe(20);
        expect(wait(open('herbloreshop', { [NEWT]: 813 }), NEWT)).toBe(200);
        expect(wait(open('herbloreshop', { [VIAL]: 806 }), VIAL)).toBe(300);
    });

    test('nothing to wait for on a normal shelf, or for what a player sold', () => {
        expect(wait(open('herbloreshop'), NEWT, 10)).toBeNull();
        expect(wait(open('herbloreshop', {}, [{ id: HAMMER, count: 5 }]), HAMMER)).toBeNull();
    });

    test('every shop loses a surplus of its own lines, so a shelf that is not waited for is only too full', () => {
        const stays = shopLayouts().flatMap(l =>
            l.stock.filter(i => i.count > 0 && !(i.rate > 0)).map(i => [l.name, i.id]),
        );
        expect(stays).toEqual([]);
    });
});

/** shop.rs2 calc_shop_value and adjusted_item_cost_buying, line by line. */
function serverPrice(cost: number, haggle: number, sell: number, diff: number): number {
    let int5 = Math.min(1000, Math.max(-5000, diff * haggle));
    int5 = Math.max(100, sell - int5);
    const value = Math.trunc((int5 * cost) / 1000);
    return value < 1 ? 1 : value;
}
/** What the server counts for `amount` units with `over` too many on the shelf: shop.rs2 buy_item, Ironman.ts, Player.ts. */
function serverCounts(cost: number, haggle: number, sell: number, over: number, amount: number): number {
    const normal = serverPrice(cost, haggle, sell, 0);
    let sum = 0;
    for (let i = 0; i < amount; i++) {
        const paid = serverPrice(cost, haggle, sell, over - i);
        if (paid <= normal * 0.9) sum += Math.floor(normal - paid);
    }
    return sum;
}

describe("against the server's own configs and formula", () => {
    /** Every way a shop is opened: inventory, title, sell multiplier, haggle. */
    const opened: [string, string, number, number][] = [];
    for (const npc of readConfigs('npc').values()) {
        const params = new Map((npc.param ?? []).map(p => [p.split(',')[0]!, p.slice(p.indexOf(',') + 1)]));
        if (!params.has('owned_shop')) continue;
        const [sell, haggle] = [params.get('shop_sell_multiplier') ?? 100, params.get('shop_delta') ?? 10].map(Number);
        opened.push([params.get('owned_shop')!, params.get('shop_title') ?? '', sell!, haggle!]);
    }
    let calls = 0;
    for (const [, text] of readScripts())
        for (const call of text.split('\n').filter(l => l.includes('~openshop('))) {
            calls++;
            const args = call.slice(call.indexOf('(') + 1, call.lastIndexOf(')')).split(',');
            const title = args.slice(4).join(',').trim().replaceAll('"', '');
            opened.push([args[0]!.trim(), title, Number(args[2]), Number(args[3])]);
        }

    test('every shop is opened with prices we know', () => {
        expect(calls).toBeGreaterThan(5);
        expect(opened.length).toBeGreaterThan(120);
        for (const [inv, title, sellMultiplier, haggle] of opened) {
            const layout = shopLayouts().find(l => l.name === inv);
            if (!layout) continue; // no stock of its own: nothing an Iron Man may buy
            expect({ inv, title, prices: layout.titles.get(title) ?? [] }).toEqual({
                inv,
                title,
                prices: expect.arrayContaining([{ sellMultiplier, haggle }]),
            });
            expect(haggle).toBeLessThanOrEqual(40);
        }
    });

    test('our figure is never under the one it counts, and the same where one shop fits', () => {
        const costs = new Map([...readConfigs('obj')].map(([n, c]) => [configId('obj', n), Number(c.cost?.[0] ?? 1)]));
        for (const [inv, title, sell, haggle] of opened) {
            const layout = shopLayouts().find(l => l.name === inv);
            if (!layout) continue;
            const items = layout.stock.map((s, slot) => line(slot, { ...s, baseCost: costs.get(s.id) ?? 1 }));
            const shop = { isOpen: true, title, shopItems: items, playerItems: [], shopConfig: PRICES };
            const prices = shopPrices(shop);
            const wrong: unknown[] = [];
            for (const { id, count, baseCost } of items.filter(l => l.count > 0)) {
                for (let over = 0; over <= 60; over++)
                    for (const amount of [1, 5, 10]) {
                        const ours = Math.max(
                            ...prices.map(p => shopAdvantage({ count: count + over, baseCost }, count, amount, p)),
                        );
                        const servers = serverCounts(baseCost, haggle, sell, over, amount);
                        if (prices.length > 1 ? ours < servers : ours !== servers)
                            wrong.push({ inv, title, id, over, amount, ours, servers });
                    }
            }
            expect(wrong).toEqual([]);
        }
    });

    test('at a shop with a step of 30 the client says 10, and four units over are refused', () => {
        const [inv] = opened.find(
            ([name, , sell, haggle]) => haggle === 30 && sell === 1000 && shopLayouts().some(l => l.name === name),
        )!;
        const { id, count } = shopLayouts()
            .find(l => l.name === inv)!
            .stock.find(s => s.count > 0)!;
        const filled = (over: number) => open(inv, { [id]: count + over });
        expect(filled(0).shopConfig.haggle).toBe(10);
        // the line costs 100: 9% off is not counted yet, 12% is
        expect([refuse(filled(3), id), refuse(filled(4), id)]).toEqual([null, 'overstocked']);
    });

    test('the client is not believed: 10 a unit and 100 a thousand are what it says when nothing was sent', () => {
        const razmire = open('razmirebuildingstore');
        for (const shopConfig of [PRICES, { buyMultiplier: 60, sellMultiplier: 100, haggle: 10 }]) {
            expect(shopPrices({ ...razmire, shopConfig })).toEqual([{ sellMultiplier: 1050, haggle: 40 }]);
        }
        const { id, count } = shopLayouts().find(l => l.name === 'razmirebuildingstore')!.stock[0]!;
        expect(refuse(open('razmirebuildingstore', { [id]: count + 2 }), id)).toBeNull();
        expect(refuse(open('razmirebuildingstore', { [id]: count + 3 }), id)).toBe('overstocked');
    });

    test('a shop no config fits has no known prices', () => {
        const stranger = { ...open('herbloreshop'), title: 'Nowhere', shopItems: [line(0, { id: 1 })] };
        expect(shopPrices(stranger)).toEqual([]);
    });
});

/** `take` of `obj` with only those left on the shelf `inv`. */
const last = (inv: string, obj: string, take: number) => {
    const shop = open(inv);
    const id = configId('obj', obj)!;
    const cost = Number(readConfigs('obj').get(obj)!.cost![0]);
    const base = shopLayouts()
        .find(l => l.name === inv)!
        .stock.find(l => l.id === id)!.count;
    return Math.max(...shopPrices(shop).map(p => orderCost({ count: take, baseCost: cost }, base, take, p)));
};
describe('the coins drawn for a dear purchase', () => {
    test('buy the last of the shelf too', () => {
        const objs: Record<string, string> = {
            Earmuffs: 'slayer_earmuffs',
            'Nose peg': 'slayer_nosepeg',
            'Mirror shield': 'slayer_mirror_shield',
            'Leaf-bladed spear': 'slayer_leafbladed_spear',
            'Bag of salt': 'slayer_bag_of_salt',
        };
        for (const { item, cost, take = 1, atEmpty = cost * take } of SLAYER_GEAR)
            expect([item, atEmpty >= last('slayershop', objs[item]!, take)]).toEqual([item, true]);
        expect(last('dragonswordshop', 'dragon_dagger', 1)).toBe(MELEE_WEAPON.coins);
        expect(last('axeshop', 'steel_axe', 1) + 1).toBeLessThanOrEqual(AXE_COINS);
        expect(KIT_SHOPS.find(s => s.item === 'Steel axe')!.price).toBe(AXE_COINS);
    });
});
