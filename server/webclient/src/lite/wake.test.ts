import { describe, expect, test } from 'bun:test';

import { Wake } from './wake.js';

describe('Wake', () => {
    test('a wake ends the wait at once, and the next one waits again', async () => {
        const w = new Wake();
        const start = performance.now();
        const waiting = w.until(start + 5000);
        w.wake();
        expect(await waiting).toBe(true);
        expect(performance.now() - start).toBeLessThan(1000);
        expect(await w.until(performance.now() + 15)).toBe(false);
    });

    test('a wake that came between two waits is not lost', async () => {
        const w = new Wake();
        w.wake();
        w.wake();
        expect(await w.until(performance.now() + 5000)).toBe(true);
        expect(await w.until(performance.now() + 5)).toBe(false);
    });

    test('past the deadline it is the frame that runs, wake or not', async () => {
        const w = new Wake();
        w.wake();
        expect(await w.until(performance.now() - 1)).toBe(false);
    });
});
