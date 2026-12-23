import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    dropRestocks,
    refillMs,
    RESTOCK_ALL,
    RESTOCK_MAX_MS,
    RESTOCK_MIN_MS,
    RESTOCK_TRIES,
    restockBook,
} from '../../lib/restock';

const dir = mkdtempSync(join(tmpdir(), 'restocks-'));
afterAll(() => rmSync(dir, { recursive: true }));

const line = (short: number, each: number) => ({ shop: 'Aubury', item: 'Mind rune', short, each });

let n = 0;
/** Processes that share one file. */
const processes = () => {
    const path = join(dir, `${n++}.json`);
    const warned: string[] = [];
    return { path, warned, start: () => restockBook({ path, warn: m => warned.push(m) }) };
};
/** A look that finds `short` still wanted, with `got` bought since the last. */
const look = (short: number, got = 0, leg = 'magic') => ({
    leg,
    lacks: [line(short, 10)],
    bought: { 'mind rune': got },
});
/** The waits of looks each in a process of its own. */
const waits = (p: ReturnType<typeof processes>, looks: [short: number, got: number][]) =>
    looks.map(([short, got]) => p.start().wait('magic', look(short, got)));

describe('the waits for a sold-out shelf', () => {
    test('end after the second that brought nothing, over any number of processes and hours', () => {
        const p = processes();
        expect(p.start().left('magic')).toBe(true);
        expect(
            waits(p, [
                [100, 0],
                [100, 0],
                [100, 0],
                [100, 0],
            ]),
        ).toEqual([1, 2, null, null]);
        expect(p.start().left('magic')).toBe(false);
        // another leg has its own
        expect(p.start().wait('runes', look(5))).toBe(1);
        expect(p.warned).toEqual([]);
    });

    test('a later look that buys a share of it opens them again', () => {
        const p = processes();
        waits(p, [
            [100, 0],
            [100, 0],
            [100, 0],
        ]);
        expect(
            waits(p, [
                [80, 20],
                [80, 0],
                [80, 0],
            ]),
        ).toEqual([1, 2, null]);
    });

    test('go on to RESTOCK_TRIES in a row while each brings little, and past them where one brought its share', () => {
        const few = Array.from({ length: RESTOCK_TRIES + 1 }, (): [number, number] => [100, 1]);
        expect(waits(processes(), few)).toEqual([1, 2, 3, 4, 5, 6, null]);
        const share = Array.from({ length: RESTOCK_TRIES + 1 }, (): [number, number] => [50, 10]);
        expect(waits(processes(), share).at(-1)).toBe(1);
        // it came in full, and now another line is out
        const p = processes();
        waits(p, [
            [100, 0],
            [100, 1],
        ]);
        const other = { leg: 'magic', lacks: [{ ...line(9, 10), item: 'Air rune' }], bought: { 'mind rune': 100 } };
        expect(p.start().wait('magic', other)).toBe(1);
    });

    test('are bounded in all, whatever they bring, until the leg is done', () => {
        const p = processes();
        const all = waits(
            p,
            Array.from({ length: 200 }, () => [10, 90]),
        );
        expect(all.filter(w => w !== null)).toHaveLength(RESTOCK_ALL);
        p.start().done('magic');
        expect(p.start().wait('magic', look(10))).toBe(1);
        dropRestocks(p.path);
        expect(p.start().wait('magic', look(10))).toBe(1);
    });

    test('name the leg that waits until it is played to another end', () => {
        const p = processes();
        expect(p.start().waiting()).toBeNull();
        p.start().wait('glass/buckets', look(8, 0, 'glass'));
        expect(p.start().waiting()).toBe('glass');
        p.start().played('temple');
        expect(p.start().waiting()).toBe('glass');
        p.start().played('glass');
        expect(p.start().waiting()).toBeNull();
    });

    test('a leg left behind stays so until a leg is done, or it runs something else', () => {
        const p = processes();
        p.start().leave('magic', 'a');
        expect([p.start().isLeft('magic', 'a'), p.start().isLeft('magic', 'b')]).toEqual([true, false]);
        expect(p.start().isLeft('wood', 'a')).toBe(false);
        p.start().idle();
        expect(p.start().isLeft('magic', 'a')).toBe(true);
        p.start().reached();
        expect(p.start().isLeft('magic', 'a')).toBe(false);
    });

    test('a wait that cannot be counted is none', () => {
        const warned: string[] = [];
        const book = restockBook({ path: '/proc/none/restocks.json', warn: m => warned.push(m) });
        expect(book.wait('magic', look(1))).toBeNull();
        expect(warned).toHaveLength(1);
    });

    test('last as long as the slowest line takes, within 5 to 15 minutes', () => {
        expect(refillMs([line(10, 10)], 400)).toBe(RESTOCK_MIN_MS);
        expect(refillMs([line(10, 10), line(100, 10)], 400)).toBe(400_000);
        expect(refillMs([line(50, 300)], 400)).toBe(RESTOCK_MAX_MS);
    });
});
