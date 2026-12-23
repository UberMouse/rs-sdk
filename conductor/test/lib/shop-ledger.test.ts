import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    asked,
    countDoubt,
    countLanded,
    countSaved,
    dropShopLedger,
    leftInAll,
    leftInLife,
    mayRisk,
    mayStillSave,
    openShopLedger,
    purchasesUnderWay,
    resetShopLedger,
    savedSoFar,
    serverSum,
    keepPrices,
    pricesAsked,
} from '../../lib/shop-ledger';

const SHOP = 'Magic Guild Store';
const LAW = 563;
const NATURE = 561;

let dir: string;
let path: string;
let warned: string[];
/** A client starting, its server's sum not read yet. */
const start = (server = 'game') => openShopLedger({ path, server, warn: l => warned.push(l) });

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ledger-'));
    path = join(dir, 'bot', 'shop-advantage.json');
    warned = [];
    resetShopLedger();
});
afterEach(() => {
    setSystemTime();
    resetShopLedger();
    rmSync(dir, { recursive: true, force: true });
});

describe('what one item may save in one visit', () => {
    test("25 coins once the server's sum is known, 5 while it is not, and 5 again when it cannot be read", () => {
        start();
        expect(mayStillSave(SHOP, LAW)).toBe(5);
        serverSum(0);
        expect(mayStillSave(SHOP, LAW)).toBe(25);
        serverSum(null);
        expect(mayStillSave(SHOP, LAW)).toBe(5);
    });

    test('counts together whatever was sent for it, and not for another item or shop', () => {
        start();
        serverSum(0);
        countSaved(SHOP, LAW, 10);
        countSaved(SHOP, LAW, 12);
        expect(mayStillSave(SHOP, LAW)).toBe(3);
        expect(mayStillSave(SHOP, NATURE)).toBe(25);
        expect(mayStillSave('Rune Shop', LAW)).toBe(25);
        // more than the 5 that hold without the server's sum
        serverSum(null);
        expect(mayStillSave(SHOP, LAW)).toBe(0);
    });

    test('is another visit ten minutes after the last purchase, and not when the clock went back', () => {
        setSystemTime(new Date('2026-01-01T12:00:00Z'));
        start();
        serverSum(0);
        countSaved(SHOP, LAW, 25);
        setSystemTime(new Date('2026-01-01T12:09:59Z'));
        expect(mayStillSave(SHOP, LAW)).toBe(0);
        setSystemTime(new Date('2026-01-01T11:00:00Z'));
        expect(mayStillSave(SHOP, LAW)).toBe(0);
        setSystemTime(new Date('2026-01-01T12:10:00Z'));
        expect(mayStillSave(SHOP, LAW)).toBe(25);
        expect(savedSoFar()).toBe(25);
    });
});

describe('what may be saved in all', () => {
    test('500, counted from the sending on: the last visits get what is left', () => {
        start();
        serverSum(480);
        expect(mayStillSave(SHOP, LAW)).toBe(20);
        countSaved(SHOP, LAW, 20);
        expect([leftInAll(), mayStillSave(SHOP, NATURE)]).toEqual([0, 0]);
    });

    test("the server's sum replaces a lower count only", () => {
        countSaved(SHOP, LAW, 20);
        serverSum(8);
        expect(savedSoFar()).toBe(20);
        serverSum(70);
        expect(savedSoFar()).toBe(70);
        serverSum(null);
        expect(savedSoFar()).toBe(70);
    });

    test('what was sent while the server was being asked is added to its answer', () => {
        countSaved(SHOP, LAW, 5);
        const before = asked();
        countSaved(SHOP, NATURE, 10);
        serverSum(40, before);
        expect(savedSoFar()).toBe(50);
    });
});

describe('on disk', () => {
    test('a client that restarts in the middle of a visit goes on with it', () => {
        start();
        serverSum(100);
        countSaved(SHOP, LAW, 22);
        start();
        expect([savedSoFar(), mayStillSave(SHOP, LAW), mayStillSave(SHOP, NATURE)]).toEqual([122, 0, 5]);
        serverSum(100);
        expect([savedSoFar(), mayStillSave(SHOP, LAW)]).toEqual([122, 3]);
    });

    test('by server: another stack is another account', () => {
        start('a');
        countSaved(SHOP, LAW, 4);
        start('b');
        expect(savedSoFar()).toBe(0);
        countSaved(SHOP, LAW, 1);
        start('a');
        expect(savedSoFar()).toBe(4);
        dropShopLedger(path, 'a', l => warned.push(l));
        start('a');
        expect(savedSoFar()).toBe(0);
        start('b');
        expect(savedSoFar()).toBe(1);
    });

    test('one that cannot be read allows nothing, says so, and is left as it is', () => {
        start();
        countSaved(SHOP, LAW, 1);
        for (const bad of ['{"game":{"sum"', '{"game":{"sum":null,"visits":{}}}', 'null', '[]', '']) {
            writeFileSync(path, bad);
            warned = [];
            start();
            expect([mayStillSave(SHOP, NATURE), warned.length]).toEqual([0, 1]);
            serverSum(0);
            expect(mayStillSave(SHOP, NATURE)).toBe(0);
            expect(() => countSaved(SHOP, NATURE, 1)).toThrow();
            expect(readFileSync(path, 'utf8')).toBe(bad);
        }
    });

    test('nothing is written before something is saved, nor by dropping what is not there', () => {
        start();
        dropShopLedger(path, 'game', l => warned.push(l));
        expect(existsSync(path)).toBe(false);
    });

    test("the server's sum is kept as well: a restart that cannot ask goes on with it", () => {
        start();
        serverSum(480);
        start();
        expect([savedSoFar(), leftInAll()]).toEqual([480, 20]);
    });

    test('a file that breaks in the middle of a run: what landed is still counted here', () => {
        start();
        serverSum(0);
        purchasesUnderWay(200);
        writeFileSync(path, '');
        countLanded(SHOP, LAW, 360);
        expect([savedSoFar(), leftInAll()]).toEqual([360, 140]);
        expect(warned.length).toBeGreaterThan(0);
    });

    test('two questions on their way: the sum is taken once, and neither answer settles what came after it', () => {
        start();
        countDoubt(200);
        const [first, second] = [asked(), asked()];
        serverSum(150, first);
        countDoubt(300);
        serverSum(150, second);
        expect([savedSoFar(), leftInAll()]).toEqual([150, 50]);
    });

    test('the prices asked for are kept; a file without them loads, one where they are something else does not', () => {
        start();
        serverSum(7);
        expect(pricesAsked()).toEqual([]);
        expect(keepPrices(['Law rune', 'Fire rune'])).toBe(true);
        start();
        expect([pricesAsked(), savedSoFar()]).toEqual([['Law rune', 'Fire rune'], 7]);
        const old = { sum: 30, visits: {}, doubt: 5, underWay: 0, seen: true };
        writeFileSync(path, JSON.stringify({ game: old }));
        start();
        expect([pricesAsked(), savedSoFar(), warned]).toEqual([[], 30, []]);
        writeFileSync(path, JSON.stringify({ game: { ...old, prices: 'Law rune' } }));
        start();
        expect(warned).toHaveLength(1);
        // nor are they kept in it, so that none is asked for
        expect([keepPrices(['Law rune']), pricesAsked()]).toEqual([false, []]);
    });

    test('until the server has answered once a send may risk the small part only', () => {
        start();
        // nothing on disk either: nothing at all
        expect(mayRisk()).toBe(0);
        mkdirSync(join(dir, 'bot'), { recursive: true });
        writeFileSync(path, JSON.stringify({ game: { sum: 0, visits: {}, doubt: 0, underWay: 0 } }));
        start();
        expect(mayRisk()).toBe(100);
        serverSum(null);
        expect(mayRisk()).toBe(100);
        serverSum(0);
        expect(mayRisk()).toBe(500);
        serverSum(null);
        expect(mayRisk()).toBe(500);
    });

    test('what is always at risk shrinks with what is left of a life', () => {
        start();
        const seen = [450, 500, 600, 900, 1000].map(sum => {
            serverSum(sum);
            return [mayRisk(), leftInLife()];
        });
        expect(seen).toEqual([
            [100, 550],
            [100, 500],
            [80, 400],
            [20, 100],
            [0, 0],
        ]);
    });

    test('another process may have counted more: the larger holds', () => {
        mkdirSync(join(dir, 'bot'));
        start();
        const other = { sum: 300, visits: {}, doubt: 0, underWay: 0 };
        writeFileSync(path, JSON.stringify({ game: other }));
        countSaved(SHOP, LAW, 5);
        expect(savedSoFar()).toBe(305);
        start();
        expect(savedSoFar()).toBe(305);
    });

    test("an account that cannot be read is its own server's trouble, and clearing one leaves the others", () => {
        start('a');
        countSaved(SHOP, LAW, 4);
        const file = { ...JSON.parse(readFileSync(path, 'utf8')), b: { sum: 1 } };
        writeFileSync(path, JSON.stringify(file));
        start('a');
        expect([savedSoFar(), leftInAll()]).toEqual([4, 496]);
        dropShopLedger(path, 'c', l => warned.push(l));
        expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(file);
        start('b');
        expect(leftInAll()).toBe(0);
        dropShopLedger(path, 'b', l => warned.push(l));
        start('b');
        expect(leftInAll()).toBe(500);
        start('a');
        expect(savedSoFar()).toBe(4);
    });

    test('a count that cannot be written throws', () => {
        writeFileSync(join(dir, 'bot'), 'a file where the folder goes');
        start();
        expect(() => countSaved(SHOP, LAW, 1)).toThrow();
    });
});
