import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    countSaved,
    dropShopLedger,
    leftInAll,
    mayStillSave,
    openShopLedger,
    resetShopLedger,
    savedSoFar,
    serverSum,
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
        const asked = savedSoFar();
        countSaved(SHOP, NATURE, 10);
        serverSum(40, asked);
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
        dropShopLedger(path, 'a');
        start('a');
        expect(savedSoFar()).toBe(0);
        start('b');
        expect(savedSoFar()).toBe(1);
    });

    test('one that cannot be read allows nothing, says so, and is left as it is', () => {
        start();
        countSaved(SHOP, LAW, 1);
        for (const bad of ['{"game":{"sum"', '{"game":{"sum":null,"visits":{}}}', 'null']) {
            writeFileSync(path, bad);
            warned = [];
            start();
            serverSum(0);
            expect([mayStillSave(SHOP, NATURE), warned.length]).toEqual([0, 1]);
            expect(() => countSaved(SHOP, NATURE, 1)).toThrow();
            expect(readFileSync(path, 'utf8')).toBe(bad);
        }
    });

    test('nothing is written before something is saved, nor by dropping what is not there', () => {
        start();
        serverSum(30);
        dropShopLedger(path, 'game');
        expect(existsSync(path)).toBe(false);
    });

    test('a count that cannot be written throws', () => {
        writeFileSync(join(dir, 'bot'), 'a file where the folder goes');
        start();
        expect(() => countSaved(SHOP, LAW, 1)).toThrow();
    });
});
