// The errands around the Knight's Sword of a fresh account: smithing-15 before the superheat loop, back-east and sword-pie
// after it.
import { describe, expect, test } from 'bun:test';
import backEast from '../../plans/back-east';
import shellTrip from '../../plans/shell-trip';
import stallSword from '../../plans/knights-sword-stall';
import swordPie from '../../plans/sword-pie';
import smithing15 from '../../plans/smithing-15';
import { next, paramsOf, type Past, viewOf } from '../view';
import { type World, world } from '../world';

const at = (x: number, z: number, levels: Record<string, number> = {}): World =>
    world()
        .player({ at: { x, z } })
        .levels({ Smithing: 60, Mining: 60, ...levels })
        .inv('Adamant pickaxe', 1, { id: 1271 });
const DISH = { id: 2313 };
const FLOUR = { id: 1933 };
const SHELL = { id: 2315 };
const DOUGH = { id: 1953 };

const bronze = (w: World) => next(smithing15, viewOf(smithing15, w));
const miner = (mining = 1, smithing = 1) =>
    at(2980, 3240, { Smithing: smithing, Mining: mining }).inv('Hammer', 1, { id: 2347 });

describe('smithing-15', () => {
    test('the cakes go only when a round of ore does not fit', () => {
        expect(bronze(miner().inv('Cake', 3, { id: 1891 }))).toBe('mine-tin');
        expect(bronze(miner().inv('Cake', 12, { id: 1891 }))).toBe('spare');
    });

    test('a stack of runes is one slot to drop, cakes one each', () => {
        const w = miner().inv('Air rune', 51, { id: 556 }).inv('Cake', 12, { id: 1891 });
        expect(paramsOf(smithing15, 'spare', viewOf(smithing15, w)).drop).toEqual([
            { item: '^Air rune$', count: 1 },
            { item: '^Cake$', count: 12 },
        ]);
    });

    test('with tin over and the pack full of gifts: the gifts go, then the bars, then the copper', () => {
        const over = miner(31, 8).inv('Tin ore', 9, { id: 438 }).inv('Bronze bar', 5, { id: 2349 });
        const gifts = ['Tinderbox', 'Bucket', 'Pot', 'Shortbow', 'Bronze axe', 'Wooden shield', 'Bronze sword'];
        expect(bronze(gifts.reduce((w, name, i) => w.inv(name, 1, { id: 9000 + i }), over))).toBe('spare');
        expect(bronze(over)).toBe('drop-bronze');
        expect(bronze(miner(31, 8).inv('Tin ore', 9, { id: 438 }))).toBe('mine-copper');
    });

    test('the Hammer first, while there are coins for it', () => {
        expect(bronze(at(2980, 3240, { Smithing: 1, Mining: 1 }))).toBe('hammer');
    });

    test('the bronze is dropped once the ore is smelted, and that ends it', () => {
        const bars = miner(40, 17).inv('Bronze bar', 9, { id: 2349 });
        expect(bronze(bars)).toBe('drop-bronze');
        expect(smithing15.until!(viewOf(smithing15, bars))).toBe(false);
        expect(smithing15.until!(viewOf(smithing15, miner(40, 17)))).toBe(true);
    });
});

const east = (w: World, past: Past = {}) =>
    next(backEast, viewOf(backEast, w, { bank: { Coins: 5_000, 'Iron bar': 10 }, ...past }));
const yanille = () => at(2612, 3092);
const shopper = () => yanille().inv('Coins', 500, { id: 995 }).inv('Iron bar', 2, { id: 2351 });

describe('back-east', () => {
    test('bank, shop, sink, dough and shell, for each', () => {
        const past = { ran: ['pack'] };
        expect(east(yanille())).toBe('pack');
        expect(east(shopper(), past)).toBe('shop-frenita');
        const bought = shopper().inv('Pie dish', 3, DISH).inv('Pot of flour', 3, FLOUR);
        expect(east(bought.inv('Jug', 1, { id: 1935 }), past)).toBe('fill-jug');
        expect(east(bought.inv('Jug of water', 1, { id: 1937 }), past)).toBe('dough');
        const second = shopper().inv('Pie shell', 1, SHELL).inv('Pie dish', 1, DISH);
        expect(east(second.inv('Pastry dough', 1, DOUGH).inv('Jug', 1, { id: 1935 }), past)).toBe('shell');
    });

    test('the second round asks Frenita only for what is missing', () => {
        const w = shopper().inv('Pie shell', 1, SHELL).inv('Pot of flour', 1, FLOUR).inv('Jug', 1, { id: 1935 });
        expect(paramsOf(backEast, 'shop-frenita', viewOf(backEast, w)).buy).toMatchObject([
            { item: 'Pie dish', count: 2 },
            { item: 'Pot of flour', count: 1 },
        ]);
    });

    test('with its shells to the market for food, then the ship', () => {
        expect(east(shopper().inv('Pie shell', 3, SHELL))).toBe('to-market');
        const ardougne = at(2660, 3305).inv('Coins', 400, { id: 995 }).inv('Pie shell', 2, SHELL);
        expect(east(ardougne.inv('Cake', 5, { id: 1891 }))).toBe('sail-brimhaven');
        // a restart past Yanille does not go back for a shell
        expect(east(at(2660, 3305).inv('Cake', 5, { id: 1891 }).inv('Coins', 400, { id: 995 }))).toBe('sail-brimhaven');
    });

    test("from the loop's rocks, between Yanille and Ardougne: to Yanille, or on when packed", () => {
        expect(east(at(2631, 3142))).toBe('pack');
        expect(east(at(2631, 3199))).toBe('pack');
        expect(east(at(2631, 3142).inv('Pie shell', 3, SHELL))).toBe('to-market');
    });

    test('a dish sold out: it waits by the counter and asks again', () => {
        const last = { phase: 'shop-frenita', status: 'failed', reason: 'sold out' } as const;
        expect(east(shopper(), { failed: ['shop-frenita'], last })).toBe('shop-frenita-refill');
    });
});

const trip = (w: World) => next(shellTrip, viewOf(shellTrip, w, { bank: {} }));
const purse = (x: number, z: number) => at(x, z).inv('Coins', 400, { id: 995 }).inv('Iron bar', 2, { id: 2351 });
const cakes = (w: World) => w.inv('Cake', 6, { id: 1891 });
describe('shell-trip', () => {
    test('west without a shell, whatever food is held, and east with them', () => {
        expect(trip(purse(3020, 3300))).toBe('sail-musa');
        expect(trip(purse(2772, 3228))).toBe('sail-ardougne');
        expect(trip(cakes(purse(2683, 3271)))).toBe('to-frenita');
        expect(trip(cakes(purse(2566, 3098)))).toBe('shop-frenita');
        const full = cakes(purse(2566, 3098)).inv('Pie shell', 3, SHELL);
        expect(trip(full)).toBe('to-harbour');
        expect(trip(cakes(purse(2683, 3271)).inv('Pie shell', 3, SHELL))).toBe('sail-brimhaven');
    });
});

const ladder = (hp: number) =>
    at(3009, 3150).player({ hp, maxHp: 45 }).quests({ squire: 'started' }).inv('Cake', 3, { id: 1891 });
const descent = (hp: number) => next(stallSword, viewOf(stallSword, ladder(hp), { bank: { 'Iron bar': 2 } }));
describe('knights-sword-stall', () => {
    test('hurt, it eats its cakes before it goes down', () => {
        expect(descent(20)).toBe('eat-before-descent');
        expect(descent(40)).toBe('enter-dungeon');
    });
});

const pie = (w: World) => next(swordPie, viewOf(swordPie, w));
const sarim = (cooking = 1, bars = 2) => {
    const w = at(3014, 3215, { Cooking: cooking }).inv('Coins', 300, { id: 995 }).inv('Pie shell', 1, SHELL);
    return bars > 0 ? w.inv('Iron bar', bars, { id: 2351 }) : w;
};
const bought = (w: World) => paramsOf(swordPie, 'shop-sardines', viewOf(swordPie, w)).buy;
const RAW = { id: 327 };
const UNCOOKED = { id: 2321 };

describe('sword-pie', () => {
    test('the empty pots and jug go first, and the sardines leave a slot for the Redberry', () => {
        expect(pie(sarim().inv('Pot', 2, { id: 1931 }).inv('Jug', 1, { id: 1935 }))).toBe('spare');
        const tight = sarim().inv('Cake', 10, { id: 1891 });
        const buy = paramsOf(swordPie, 'shop-sardines', viewOf(swordPie, tight)).buy;
        expect(buy).toEqual([{ item: 'Raw sardine', count: 12 }]);
    });

    test('sardines and the Redberry, both to the range, and the pie put together there', () => {
        const berry = { id: 1951 };
        expect(pie(sarim())).toBe('shop-sardines');
        expect(pie(sarim().inv('Raw sardine', 14, RAW))).toBe('shop-berries');
        expect(pie(sarim(9).inv('Raw sardine', 4, RAW).inv('Redberries', 1, berry))).toBe('cook-sardines');
        expect(pie(sarim(24).inv('Raw sardine', 4, RAW).inv('Redberries', 1, berry))).toBe('cook-sardines');
        expect(pie(sarim(24).inv('Redberries', 1, berry))).toBe('berries');
        expect(pie(sarim(24).inv('Uncooked berry pie', 1, UNCOOKED))).toBe('cook-pie');
    });

    test('a burnt pie: the second shell, with the Cooking the first one left', () => {
        expect(pie(sarim(30))).toBe('shop-berries');
    });

    test('no bars brought: iron on the way to the furnace', () => {
        const none = sarim(30, 0).inv('Uncooked berry pie', 1, UNCOOKED);
        expect(pie(none)).toBe('mine-iron');
        expect(pie(none.inv('Iron ore', 6, { id: 440 }))).toBe('smelt-iron');
    });

    // run 3: no bar in the bank after a bare shelf, and the pack full of cakes and sardines at the rocks
    test('no bars brought: the pack keeps room for the ore', () => {
        const eight = sarim(1, 0).inv('Pie shell', 3, SHELL).inv('Cake', 8, { id: 1891 });
        expect(bought(eight)).toEqual([{ item: 'Raw sardine', count: 11 }]);
        expect(bought(eight.inv('Iron bar', 2, { id: 2351 }))).toEqual([{ item: 'Raw sardine', count: 12 }]);
        const full = eight.inv('Raw sardine', 13, RAW).inv('Redberries', 1, { id: 1951 });
        expect(pie(full)).toBe('ore-room');
        expect(paramsOf(swordPie, 'ore-room', viewOf(swordPie, full)).drop).toEqual([
            { item: '^Cake$', count: 3 },
            { item: '^Raw sardine$', count: 2 },
        ]);
        const roomy = sarim(1, 0).inv('Cake', 5, { id: 1891 }).inv('Raw sardine', 9, RAW);
        expect(pie(roomy.inv('Redberries', 1, { id: 1951 }))).toBe('mine-iron');
    });

    test('no shell and no pie is a dead end', () => {
        const ends = swordPie.deadEnds!['no-shell']!;
        expect(ends(viewOf(swordPie, at(3014, 3215)))).toBe(true);
        expect(ends(viewOf(swordPie, sarim()))).toBe(false);
        expect(pie(at(3014, 3215, { Cooking: 5 }).inv('Coins', 300, { id: 995 }))).toBeUndefined();
    });
});
