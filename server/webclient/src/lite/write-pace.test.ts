import { describe, expect, test } from 'bun:test';

import { WritePace } from './write-pace.js';

describe('WritePace', () => {
    test('the first three leave at once, then one a frame', () => {
        let now = 1000;
        const pace = new WritePace(() => now);
        expect([pace.take(), pace.take(), pace.take(), pace.take()]).toEqual([true, true, true, false]);
        now += 20;
        expect([pace.take(), pace.take()]).toEqual([true, false]);
    });

    test('asked every millisecond, 400 ms let through 22; a pause gives back no more than the first three', () => {
        let now = 0;
        const pace = new WritePace(() => now);
        let sent = 0;
        for (; now < 400; now++) sent += pace.take() ? 1 : 0;
        expect(sent).toBe(22);
        now += 60_000;
        expect([pace.take(), pace.take(), pace.take(), pace.take()]).toEqual([true, true, true, false]);
    });
});
