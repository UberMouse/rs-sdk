import { describe, expect, test } from 'bun:test';
import type { ShopItem } from '../../../sdk/types';
import {
    buyRefusal,
    defaultStock,
    shopAdvantage,
    shopLayouts,
    setShopAdvantage,
    surplusTicks,
} from '../../lib/shop-stock';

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
    return { isOpen: true, title: [...layout.titles][0]!, shopItems, playerItems: [], shopConfig: PRICES };
}
const lineOf = (shop: ReturnType<typeof open>, id: number) => shop.shopItems.find(i => i.id === id)!;
const refuse = (shop: ReturnType<typeof open>, id: number, amount = 1) =>
    buyRefusal(shop, lineOf(shop, id), amount, true)?.reason ?? null;

describe('defaultStock', () => {
    test('every shop of the game is known by its layout and title, whatever players sold to it', () => {
        expect(shopLayouts().length).toBeGreaterThan(100);
        for (const { name, stock } of shopLayouts()) {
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
                ![...a.titles].some(t => b.titles.has(t)),
        )!;
    const extra = long.stock.slice(short.stock.length);
    const sold = open(short.name, {}, extra);
    expect(defaultStock(sold)!.has(extra.at(-1)!.id)).toBe(false);
    expect(refuse(sold, extra.at(-1)!.id)).toBe('unstocked');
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
        // 10 a thousand less for each one over: ten over is the first at nine tenths
        expect(refuse(open('herbloreshop', { [NEWT]: 809 }), NEWT, 10)).toBeNull();
        expect(refuse(open('herbloreshop', { [NEWT]: 810 }), NEWT, 1)).toBe('overstocked');
    });

    test('an order may gain a few coins, until half of what a life allows is gone', () => {
        const shop = open('herbloreshop', { [VIAL]: 801 });
        const twoCoins = { ...shop.shopItems.find(i => i.id === VIAL)!, baseCost: 2 };
        expect(buyRefusal(shop, twoCoins, 1)).toBeNull();
        setShopAdvantage(500);
        try {
            expect(buyRefusal(shop, twoCoins, 1)?.reason).toBe('overstocked');
        } finally {
            setShopAdvantage(0);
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

const wait = (shop: ReturnType<typeof open>, id: number, amount = 1) => surplusTicks(shop, lineOf(shop, id), amount);

describe('surplusTicks', () => {
    test("the units that have to go, at the item's own rate", () => {
        // an Eye of newt goes every 20 ticks, a Vial every 100; from nine over one unit costs over nine tenths again
        expect(wait(open('herbloreshop', { [NEWT]: 810 }), NEWT)).toBe(20);
        expect(wait(open('herbloreshop', { [NEWT]: 819 }), NEWT)).toBe(200);
        expect(wait(open('herbloreshop', { [VIAL]: 812 }), VIAL)).toBe(300);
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
