import { describe, expect, test } from 'bun:test';
import { delayOf, TimerQueue, type TimeSource, virtualTimers } from '../../local/clock/timers';

/** A clock moved by hand: `run(until)` fires what is due on the way, in order. */
function manual(start = 1_000) {
    const queue = new TimerQueue();
    let now = start;
    const source: TimeSource = { now: () => now, touched: () => {} };
    const run = (until: number) => {
        while (queue.next() <= until) {
            now = Math.max(now, queue.next());
            queue.take(now)!.run();
        }
        now = until;
    };
    return { queue, timers: virtualTimers(queue, source), run };
}

describe('TimerQueue', () => {
    test('gives timers by due time, and by creation among equals', () => {
        const q = new TimerQueue();
        const got: string[] = [];
        for (const [at, name] of [
            [30, 'c'],
            [10, 'a1'],
            [20, 'b'],
            [10, 'a2'],
        ] as const)
            q.add(at, () => got.push(name));
        expect(q.next()).toBe(10);
        expect(q.take(9)).toBeNull();
        for (let t = q.take(100); t; t = q.take(100)) t.run();
        expect(got).toEqual(['a1', 'a2', 'b', 'c']);
        expect(q.next()).toBe(Infinity);
    });

    test('stays ordered under removals from anywhere, and counts what keeps the process alive', () => {
        const q = new TimerQueue();
        const timers = Array.from({ length: 200 }, (_, i) => q.add((i * 7919) % 211, () => {}, i % 2 === 0));
        for (const [i, t] of timers.entries()) if (i % 3 === 0) q.remove(t);
        q.remove(timers[0]!); // again: nothing
        const left = timers.filter((_, i) => i % 3 !== 0);
        expect(q.refs).toBe(left.filter(t => t.ref).length);
        const order: number[] = [];
        for (let t = q.take(Infinity); t; t = q.take(Infinity)) order.push(t.at);
        expect(order).toEqual(left.map(t => t.at).sort((a, b) => a - b));
        expect(q.refs).toBe(0);
    });
});

describe('virtual timers', () => {
    test("follow Node's rule for odd delays", () => {
        expect([0, -5, NaN, undefined, 2 ** 31, 1.5, '20'].map(delayOf)).toEqual([1, 1, 1, 1, 1, 1.5, 20]);
    });

    test('an interval keeps its period, and its callback can clear it', () => {
        const { timers, run } = manual();
        let n = 0;
        const h = timers.setInterval(() => {
            if (++n === 3) timers.clear(h);
        }, 20);
        run(1_059);
        expect(n).toBe(2);
        run(5_000);
        expect(n).toBe(3);
    });

    test('an interval whose callback throws goes on', () => {
        const { timers, run } = manual();
        let n = 0;
        timers.setInterval(() => {
            n++;
            throw new Error('x');
        }, 10);
        expect(() => run(1_010)).toThrow('x');
        expect(() => run(1_020)).toThrow('x');
        expect(n).toBe(2);
    });

    test('passes arguments, clears by handle and by number, refreshes and unrefs', () => {
        const { queue, timers, run } = manual();
        const got: unknown[] = [];
        timers.setTimeout((...a) => got.push(a), 5, 'a', 1);
        timers.clear(timers.setTimeout(() => got.push('cleared'), 5));
        timers.clear(+(timers.setTimeout(() => got.push('cleared by number'), 5) as unknown as number));
        timers.clear(undefined);
        const h = timers.setTimeout(() => got.push('refreshed'), 10).unref();
        expect(h.hasRef()).toBe(false);
        expect(queue.refs).toBe(1);
        run(1_008);
        h.refresh();
        run(1_017);
        expect(got).toEqual([['a', 1]]);
        run(1_018);
        expect(got).toEqual([['a', 1], 'refreshed']);
    });

    test('sleep resolves at its virtual time', async () => {
        const { timers, run } = manual();
        let woke = false;
        const s = timers.sleep(400).then(() => (woke = true));
        run(1_399);
        await Promise.resolve();
        expect(woke).toBe(false);
        run(1_400);
        await s;
        expect(woke).toBe(true);
    });
});
