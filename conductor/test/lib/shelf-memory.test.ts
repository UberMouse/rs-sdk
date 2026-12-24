import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import { recordShelves, shelfMemory, shelvesOf } from '../../lib/shelf-memory';
import { world } from '../world';

const TITLE = "Betty's Magic Emporium.";
const dir = mkdtempSync(join(tmpdir(), 'shelves-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const open = (tick: number, count: number): BotWorldState => ({
    ...world()
        .shop([{ name: 'Water rune', count, buyPrice: 4 }], {}, TITLE)
        .build(),
    tick,
});
const shut = (tick: number): BotWorldState => ({ ...world().build(), tick });

describe('shelf memory', () => {
    test('a line as last seen, whatever case it is asked in, and how long ago', () => {
        const m = shelfMemory();
        expect(m.seen(TITLE, 'Water rune', 0)).toBeUndefined();
        m.observe(open(10, 7));
        m.observe(open(12, 3));
        m.observe(shut(13));
        expect(m.seen(TITLE, 'water rune', 112)).toEqual({ count: 3, ago: 100 });
        expect(m.seen('Another shop', 'Water rune', 112)).toBeUndefined();
    });

    test('two visits tell how fast it comes back, the purchases of one do not', () => {
        const m = shelfMemory();
        for (const s of [open(0, 9), open(2, 0), shut(3), open(102, 2), open(104, 0), shut(105)]) m.observe(s);
        expect(m.seen(TITLE, 'Water rune', 104)).toEqual({ count: 0, ago: 0, each: 50 });
        m.observe(open(204, 0));
        expect(m.seen(TITLE, 'Water rune', 204)?.each).toBe(Infinity);
    });

    test('the next process goes on with it, by the wall clock where the client counts from 0 again', () => {
        const path = join(dir, 'shelves.json');
        const start = (server: string) => {
            const listeners: ((s: BotWorldState) => void)[] = [];
            const sdk = {
                onStateUpdate: (l: (s: BotWorldState) => void) => {
                    listeners.push(l);
                    return () => {};
                },
            };
            recordShelves(sdk, sdk, {
                path,
                server,
                warn: m => {
                    throw new Error(m);
                },
            });
            return { memory: shelvesOf(sdk)!, publish: (s: BotWorldState) => listeners.forEach(l => l(s)) };
        };
        const first = start('a');
        first.publish(open(500, 4));
        first.publish(shut(501));
        expect(start('a').memory.seen(TITLE, 'Water rune', 520)).toEqual({ count: 4, ago: 20 });
        expect(start('a').memory.seen(TITLE, 'Water rune', 3)!.ago).toBeLessThan(20);
        expect(start('b').memory.seen(TITLE, 'Water rune', 520)).toBeUndefined();
    });
});
