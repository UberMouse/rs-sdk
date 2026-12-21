import { describe, expect, test } from 'bun:test';
import { sleptBetween, startAwakeClock } from '../../lib/awake-clock';

const fake = () => {
    let t = 1_000_000;
    return { wall: () => t, advance: (ms: number) => (t += ms) };
};
const clockAt = (w: ReturnType<typeof fake>) =>
    startAwakeClock({ wall: w.wall, timer: false, beatMs: 5_000, gapMs: 60_000 });

describe('the awake clock', () => {
    test('runs with the wall clock while the heartbeat keeps up', () => {
        const w = fake();
        const c = clockAt(w);
        const t0 = c.now();
        for (let i = 0; i < 20; i++) {
            w.advance(5_000);
            c.beat();
        }
        expect(c.now() - t0).toBe(100_000);
        expect(c.sleeps()).toEqual([]);
    });

    test('leaves a 5-hour sleep out, and reports it once at the next heartbeat', () => {
        const w = fake();
        const c = clockAt(w);
        const seen: number[] = [];
        c.onSleep(s => seen.push(s.ms));
        const t0 = c.now();
        w.advance(5 * 3_600_000);
        c.beat();
        // the 5 s the heartbeat was due in counts as awake
        expect(c.now() - t0).toBe(5_000);
        expect(seen).toEqual([5 * 3_600_000 - 5_000]);
        c.beat();
        expect(seen).toHaveLength(1);
    });

    test('leaves out a sleep still open, asked before the heartbeat has run after the wake', () => {
        const w = fake();
        const c = clockAt(w);
        const t0 = c.now();
        w.advance(3_600_000);
        const before = c.now() - t0;
        c.beat();
        expect(before).toBe(5_000);
        expect(c.now() - t0).toBe(5_000);
    });

    test('never goes back, even when a gap passes the threshold without a jump', () => {
        const w = fake();
        const c = clockAt(w);
        const seen: number[] = [];
        for (const step of [59_000, 1_000, 1, 9_000]) {
            w.advance(step);
            seen.push(c.now());
        }
        c.beat();
        seen.push(c.now());
        expect(seen).toEqual([...seen].sort((a, b) => a - b));
    });

    test('a gap under the threshold is no sleep', () => {
        const w = fake();
        const c = clockAt(w);
        const t0 = c.now();
        w.advance(59_000);
        c.beat();
        expect(c.now() - t0).toBe(59_000);
        expect(c.sleeps()).toEqual([]);
    });
});

describe('sleptBetween', () => {
    // last heartbeat at 0, due at 5 s, woke at 1 h: lost 5 s to 1 h
    const sleeps = [{ from: 0, to: 3_600_000, ms: 3_595_000 }];
    test('counts the part of a sleep inside the span', () => {
        expect(sleptBetween(sleeps, -60_000, 3_700_000)).toBe(3_595_000);
        expect(sleptBetween(sleeps, 1_805_000, 3_700_000)).toBe(1_795_000);
        expect(sleptBetween(sleeps, 3_600_000, 3_700_000)).toBe(0);
        expect(sleptBetween(sleeps, -60_000, 0)).toBe(0);
    });
});
