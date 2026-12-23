import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dropRestocks, refillMs, RESTOCK_MAX_MS, RESTOCK_MIN_MS, RESTOCK_TRIES, restockBook } from '../../lib/restock';

const dir = mkdtempSync(join(tmpdir(), 'restocks-'));
afterAll(() => rmSync(dir, { recursive: true }));

const line = (short: number, each: number) => ({ shop: 'Aubury', item: 'Mind rune', short, each });

let n = 0;
/** Processes that share one file and a clock. */
const processes = () => {
    const path = join(dir, `${n++}.json`);
    const clock = { ms: 1_000_000 };
    const warned: string[] = [];
    return { path, clock, warned, start: () => restockBook({ path, warn: m => warned.push(m), now: () => clock.ms }) };
};

describe('the waits for a sold-out shelf', () => {
    test('are counted over the processes, up to RESTOCK_TRIES in a row for one leg', () => {
        const p = processes();
        const waits = Array.from({ length: RESTOCK_TRIES + 1 }, () => {
            p.clock.ms += RESTOCK_MAX_MS;
            return p.start().wait('magic');
        });
        expect(waits).toEqual([1, 2, 3, 4, 5, 6, null]);
        expect(p.start().wait('runes')).toBe(1);
        // hours later it is a new row
        p.clock.ms += 3 * 3_600_000;
        expect(p.start().wait('magic')).toBe(1);
        expect(p.warned).toEqual([]);
    });

    test('begin anew once the leg is done, and with another save', () => {
        const p = processes();
        const book = p.start();
        book.wait('magic');
        book.done('magic');
        expect(p.start().wait('magic')).toBe(1);
        dropRestocks(p.path);
        expect(p.start().wait('magic')).toBe(1);
    });

    test('a wait that cannot be counted is none', () => {
        const warned: string[] = [];
        const book = restockBook({ path: '/proc/none/restocks.json', warn: m => warned.push(m) });
        expect(book.wait('magic')).toBeNull();
        expect(warned).toHaveLength(1);
    });

    test('last as long as the slowest line takes, within 5 to 15 minutes', () => {
        expect(refillMs([line(10, 10)], 400)).toBe(RESTOCK_MIN_MS);
        expect(refillMs([line(10, 10), line(100, 10)], 400)).toBe(400_000);
        expect(refillMs([line(50, 300)], 400)).toBe(RESTOCK_MAX_MS);
    });
});
