import { expect, test } from 'bun:test';
import { COAL_BEATS, FULL_BEATS, fullOn } from '../../lib/regicide-still';

/** Every way to put each of `n` throws a beat early, in time or late. */
const off = (n: number): number[][] => (n === 0 ? [[]] : off(n - 1).flatMap(rest => [-1, 0, 1].map(d => [...rest, d])));

test('the stoking fills the barrel in time, with any throw a beat late or early', () => {
    for (const shifts of off(COAL_BEATS.length)) {
        const at = COAL_BEATS.map((b, i) => Math.max(1, b + shifts[i]!));
        expect({ at, full: fullOn(at) ?? Infinity }).toMatchObject({ at, full: expect.any(Number) });
        expect(fullOn(at) ?? Infinity).toBeLessThanOrEqual(FULL_BEATS);
    }
});

test('too much coal boils over, one alone never fills it', () => {
    expect(fullOn([1, 1, 1, 2, 2, 3])).toBeUndefined();
    expect(fullOn([1])).toBeUndefined();
});
