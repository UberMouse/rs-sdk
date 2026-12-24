import type { LogEvent } from '../../lib/run-logs';
import { STALL_MS } from '../../lib/run-signals';
import { describe, expect, test } from 'bun:test';
import {
    BASE_TICK_MS,
    gameHours,
    gameMs,
    knownTickRate,
    MEASURE_FAILURE_SLEEP_MS,
    MEASURE_MAX_FAILURES,
    MEASURE_MAX_REQUEST_MS,
    logTickMs,
    measureTickMs,
    startTickRate,
    type TickRate,
    type TickRateSource,
    tickMsOf,
    tickRateFields,
    wallMs,
} from '../../lib/tick-rate';
import type { BotWorldState } from '../../../sdk/types';
import { definePlan, phase } from '../../lib/plan';
import waitTask from '../../tasks/wait';
import { simulate, simulatePlan } from '../simulate';
import { checkStops, formatStop, parseStop } from '../../lib/stop';
import { check } from '../../lib/run-watchdog';
import { world } from '../world';

/**
 * A gateway whose counter moves every `tickMs`, read halfway through a request that takes `latency(i)` ms; the
 * sleeps the measurement asks for are recorded. `blocked(i)` is how long the process is then blocked before it sees the
 * answer.
 */
function scriptedCounter(
    tickMs: number,
    offset: number,
    latency: (i: number) => number,
    blocked: (i: number) => number = () => 0,
) {
    let t = 0;
    let i = 0;
    const sleeps: number[] = [];
    const opts = {
        fetch: async () => {
            const block = blocked(i);
            const lat = latency(i++);
            t += lat / 2;
            const tick = 1000 + Math.floor((t + offset) / tickMs);
            t += lat / 2 + block;
            return { ok: true, json: async () => ({ bots: { a: { inGame: true, tick } } }) };
        },
        now: () => t,
        sleep: async (n: number) => {
            sleeps.push(n);
            t += n;
        },
    };
    return { opts, sleeps };
}

describe('tick-rate normalisation', () => {
    test('a log with no tickMs is a 400 ms run', () => {
        expect(tickMsOf({})).toBe(BASE_TICK_MS);
        expect(tickMsOf({ tickMs: 'x' })).toBe(BASE_TICK_MS);
        expect(tickMsOf({ tickMs: 200 })).toBe(200);
    });

    test('a 200 ms hour of wall time is two game hours', () => {
        expect(gameHours({ durationMs: 3_600_000 })).toBe(1);
        expect(gameHours({ durationMs: 3_600_000, tickMs: 200 })).toBe(2);
        expect(gameMs(1000, 200)).toBe(2000);
        expect(wallMs(2000, 200)).toBe(1000);
    });

    test("measureTickMs times the changes of the tick counter, preferring the bot's own", async () => {
        let t = 0;
        // `a` runs at 400 ms, `b` at 200: each reads its own counter.
        const fetcher = async () => ({
            ok: true,
            json: async () => ({
                bots: {
                    a: { inGame: true, tick: 50 + Math.floor((t + 130) / 400) },
                    b: { inGame: true, tick: 50 + Math.floor((t + 130) / 200) },
                    off: { inGame: false, tick: 1 },
                },
            }),
        });
        const opts = {
            fetch: fetcher,
            now: () => t,
            sleep: async (n: number) => {
                t += n;
            },
        };
        expect(await measureTickMs('http://x', 'b', opts)).toBe(200);
        t = 0;
        expect(await measureTickMs('http://x', 'a', opts)).toBe(400);
        // Not in game itself: another moving bot's counter stands in.
        t = 0;
        expect(await measureTickMs('http://x', 'off', opts)).not.toBeNull();
        expect(t).toBeLessThan(5000);
    });

    // Requests of 0 ms (every read lands a whole poll after the last, in step with a 50 ms tick) and of a jittery
    // few ms (reads straddle the counter's change at varying points).
    const latencies: [string, (i: number) => number][] = [
        ['instant', () => 0],
        ['jittery', i => [1, 7, 3, 9, 2, 6][i % 6] ?? 0],
    ];
    for (const tickMs of [50, 100, 200, 400]) {
        for (const [label, latency] of latencies) {
            test(`measureTickMs reads a ${tickMs} ms tick to 10 ms (${label} requests, every offset)`, async () => {
                for (let offset = 0; offset < tickMs; offset += tickMs / 10) {
                    const { opts } = scriptedCounter(tickMs, offset, latency);
                    const ms = await measureTickMs('http://x', 'a', opts);
                    expect(ms).not.toBeNull();
                    expect(Math.abs((ms ?? NaN) - tickMs)).toBeLessThanOrEqual(Math.min(10, tickMs * 0.1));
                }
            });
        }
    }

    test('measureTickMs polls at a quarter of the tick it is seeing, within 25 to 50 ms', async () => {
        const fast = scriptedCounter(50, 10, () => 0);
        await measureTickMs('http://x', 'a', fast.opts);
        // 50 ms until the counter has moved twice, then 25 (a quarter of 50 is under the floor).
        expect(fast.sleeps[0]).toBe(50);
        expect(fast.sleeps.at(-1)).toBe(25);
        const mid = scriptedCounter(100, 10, () => 0);
        await measureTickMs('http://x', 'a', mid.opts);
        expect(mid.sleeps.at(-1)).toBe(25);
        const slow = scriptedCounter(400, 10, () => 0);
        await measureTickMs('http://x', 'a', slow.opts);
        expect(new Set(slow.sleeps)).toEqual(new Set([50]));
    });

    test('measureTickMs is null when the counter never advances', async () => {
        let t = 0;
        const ms = await measureTickMs('http://x', 'a', {
            fetch: async () => ({ ok: true, json: async () => ({ bots: { a: { inGame: true, tick: 7 } } }) }),
            now: () => t,
            sleep: async n => {
                t += n;
            },
        });
        expect(ms).toBeNull();
        t = 0;
        const none = await measureTickMs('http://x', 'a', {
            fetch: async () => ({ ok: true, json: async () => ({ bots: { a: { inGame: false, tick: 7 } } }) }),
            now: () => t,
            sleep: async n => {
                t += n;
            },
        });
        expect(none).toBeNull();
    });

    // A run loads its plan and routes its first walk while it measures: seconds in which no poll runs, nor any timer.
    for (const [label, blocks] of [
        ['at its start', { 0: 3000 }],
        ['after a few polls', { 6: 2200 }],
        ['twice', { 0: 2200, 9: 900 }],
        ['every tenth poll', Object.fromEntries(Array.from({ length: 40 }, (_, i) => [i * 10, 700]))],
    ] as [string, Record<number, number>][]) {
        test(`measureTickMs reads the tick of a process blocked ${label}`, async () => {
            for (const tickMs of [100, 200, 400])
                for (let offset = 0; offset < tickMs; offset += tickMs / 10) {
                    // The answer waits for the process, so its counter is as old as the block is long.
                    const { opts } = scriptedCounter(
                        tickMs,
                        offset,
                        () => 2,
                        i => blocks[i] ?? 0,
                    );
                    const ms = await measureTickMs('http://x', 'a', opts);
                    expect(Math.abs((ms ?? NaN) - tickMs)).toBeLessThanOrEqual(10);
                }
        });
    }

    test('measureTickMs goes on after a poll that failed, and gives up after five in a row', async () => {
        const some = scriptedCounter(200, 0, () => 2);
        let n = 0;
        const flaky = async () => {
            if (n++ % 3 === 0) throw new Error('timed out');
            return some.opts.fetch();
        };
        expect(await measureTickMs('http://x', 'a', { ...some.opts, fetch: flaky })).toBe(200);
        let calls = 0;
        const down = async () => {
            calls++;
            throw new Error('down');
        };
        expect(await measureTickMs('http://x', 'a', { ...some.opts, fetch: down })).toBeNull();
        expect(calls).toBe(5);
    });

    test('measureTickMs gives up on a slow gateway once its requests have taken MEASURE_MAX_REQUEST_MS', async () => {
        let t = 0;
        let calls = 0;
        const ms = await measureTickMs('http://x', 'a', {
            fetch: async () => {
                calls++;
                t += 1500;
                return { ok: true, json: async () => ({ bots: { a: { inGame: true, tick: 7 } } }) };
            },
            now: () => t,
            sleep: async n => {
                t += n;
            },
        });
        expect(ms).toBeNull();
        expect(calls).toBe(Math.ceil(MEASURE_MAX_REQUEST_MS / 1500));
    });

    test('measureTickMs sleeps longer after a failed poll', async () => {
        const sleeps: number[] = [];
        await measureTickMs('http://x', 'a', {
            fetch: async () => {
                throw new Error('down');
            },
            sleep: async n => void sleeps.push(n),
        });
        expect(sleeps).toEqual(Array(MEASURE_MAX_FAILURES - 1).fill(MEASURE_FAILURE_SLEEP_MS));
    });

    test('measureTickMs starts over when the client restarts and its counter rewinds', async () => {
        let t = 0;
        const ms = await measureTickMs('http://x', 'a', {
            fetch: async () => {
                const tick = t < 900 ? 5000 + Math.floor(t / 200) : Math.floor((t - 900) / 200);
                return { ok: true, json: async () => ({ bots: { a: { inGame: true, tick } } }) };
            },
            now: () => t,
            sleep: async n => {
                t += n;
            },
        });
        expect(ms).toBe(200);
    });

    test('measureTickMs is null when it cannot tell', async () => {
        expect(
            await measureTickMs('http://x', 'a', {
                fetch: async () => ({ ok: false, json: async () => ({}) }),
                sleep: async () => {},
            }),
        ).toBeNull();
        expect(
            await measureTickMs('http://x', 'a', {
                fetch: async () => {
                    throw new Error('down');
                },
                sleep: async () => {},
            }),
        ).toBeNull();
    });

    test('startTickRate returns at once; a failed measurement warns and is recorded as unknown, with no tickMs', async () => {
        const warnings: string[] = [];
        const src = startTickRate('http://x', 'a', m => warnings.push(m), {
            fetch: async () => {
                throw new Error('down');
            },
            sleep: async () => {},
        });
        expect(src.get()).toBeUndefined();
        expect(await src.done).toEqual({ tickMsUnknown: true });
        expect(src.get()).toEqual({ tickMsUnknown: true });
        expect(warnings).toHaveLength(1);
    });

    test('startTickRate records that the client publishes at the end of the tick, measured or not', async () => {
        const { opts } = scriptedCounter(200, 0, () => 2);
        const measured = startTickRate('http://x', 'a', () => {}, { ...opts, tickEnd: true });
        expect(await measured.done).toEqual({ tickMs: 200, tickEnd: true });
        const failed = startTickRate('http://x', 'a', () => {}, {
            fetch: async () => ({ ok: false, json: async () => ({}) }),
            sleep: async () => {},
            tickEnd: true,
        });
        expect(await failed.done).toEqual({ tickMsUnknown: true, tickEnd: true });
        expect(tickRateFields({ tickMs: 200, tickEnd: true })).toEqual({ tickMs: 200, tickEnd: true });
    });
});

describe("a log's tick length is in its start event or its tick-rate event", () => {
    test('either placement reads, the start event first; none is 400', () => {
        expect(logTickMs([{ type: 'start', tickMs: 200 }])).toBe(200);
        expect(logTickMs([{ type: 'start' }, { type: 'tick-rate', tickMs: 200 }])).toBe(200);
        expect(
            logTickMs([
                { type: 'start', tickMs: 200 },
                { type: 'tick-rate', tickMs: 400 },
            ]),
        ).toBe(200);
        expect(logTickMs([{ type: 'start' }, { type: 'select' }])).toBe(BASE_TICK_MS);
    });

    // As conductor4w5's herblore-loop recorded its 100 ms run (2026-12-21T21-05-50-639Z), and as a run says it now.
    for (const flag of [{ tickMs: 400, tickMsAssumed: true as const }, { tickMsUnknown: true as const }]) {
        test(`not measured (${JSON.stringify(flag)}): the finished phase runs show it, else it is unknown`, () => {
            const rate = { type: 'tick-rate', ...flag };
            const ends = [
                { type: 'phase-end', durationMs: 27050, ticks: 270 },
                { type: 'phase-end', durationMs: 3000, ticks: 30 },
            ];
            const brief = { type: 'phase-end', durationMs: 400, ticks: 3 };
            expect(logTickMs([{ type: 'start' }, rate])).toBeUndefined();
            expect(logTickMs([{ type: 'start' }, rate, brief])).toBeUndefined();
            expect(logTickMs([{ type: 'start' }, rate, ...ends])).toBe(100);
            const phases = [
                { durationMs: 27050, ticks: 270 },
                { durationMs: 0, ticks: 0 },
            ];
            expect(tickMsOf({ ...flag, phases })).toBe(100);
            expect(tickMsOf(flag)).toBeUndefined();
            expect(gameHours({ durationMs: 3_600_000, ...flag })).toBeUndefined();
        });
    }
});

/** A rate that is unknown until `resolve()`, as while run-task is still measuring. */
function lateRate(): { source: TickRateSource; resolve(r: TickRate): void } {
    let rate: TickRate | undefined;
    let done!: (r: TickRate) => void;
    const promise = new Promise<TickRate>(r => (done = r));
    return {
        source: { get: () => rate, done: promise },
        resolve: r => {
            rate = r;
            done(r);
        },
    };
}

const at = (tick: number): BotWorldState => world().tick(tick).build();
const waiting = { ticks: 200 };

describe('executeTask carries the tick rate', () => {
    test('known at the start: in the start event and the result', async () => {
        const r = await simulate(waitTask, {
            params: waiting,
            timeline: [at(0)],
            stops: [parseStop('ticks:3')],
            tickRate: knownTickRate(200),
        });
        expect(r.events.find(e => e.type === 'start')).toMatchObject({ tickMs: 200 });
        expect(r.events.some(e => e.type === 'tick-rate')).toBe(false);
        expect(r.result).toMatchObject({ status: 'done', tickMs: 200 });
    });

    test('measured after the start: a tick-rate event and the result, the start without it', async () => {
        const late = lateRate();
        queueMicrotask(() => late.resolve({ tickMs: 200 }));
        const r = await simulate(waitTask, {
            params: waiting,
            timeline: [at(0)],
            stops: [parseStop('ticks:3')],
            tickRate: late.source,
        });
        expect(r.events.find(e => e.type === 'start')).not.toHaveProperty('tickMs');
        expect(r.events.filter(e => e.type === 'tick-rate')).toMatchObject([{ tickMs: 200 }]);
        expect(logTickMs(r.events as { type: string; tickMs?: unknown }[])).toBe(200);
        expect(r.result.tickMs).toBe(200);
    });

    test('an unknown rate is flagged in the start event and the result, with no tickMs', async () => {
        const r = await simulate(waitTask, {
            params: waiting,
            timeline: [at(0)],
            stops: [parseStop('ticks:3')],
            tickRate: knownTickRate({ tickMsUnknown: true }),
        });
        expect(r.events.find(e => e.type === 'start')).toMatchObject({ tickMsUnknown: true });
        expect(r.events.find(e => e.type === 'start')).not.toHaveProperty('tickMs');
        expect(r.result.tickMsUnknown).toBe(true);
        expect(r.result).not.toHaveProperty('tickMs');
    });
});

describe('a ticks stop counts from the run start', () => {
    test('a run starting at tick 100 ends 5 ticks later, not at once and not never', async () => {
        const r = await simulate(waitTask, { params: waiting, timeline: [at(100)], stops: [parseStop('ticks:5')] });
        expect(r.result).toMatchObject({ status: 'done', reason: 'reached 5 ticks' });
        const end = r.driver.state().tick;
        expect(end).toBeGreaterThanOrEqual(105);
        expect(end).toBeLessThan(110);
    });

    test('a client counter that restarts rebases instead of rewinding the run', async () => {
        // 100, 101, 102, then the client restarts at 0: 2 ticks elapsed, then 1 more each.
        const line = [100, 101, 102, 0, 1, 2, 3, 4, 5, 6, 7].map(at);
        const r = await simulate(waitTask, { params: waiting, timeline: line, stops: [parseStop('ticks:5')] });
        expect(r.result).toMatchObject({ status: 'done', reason: 'reached 5 ticks' });
        // 2 (100 to 102) + 3 (0 to 3) is 5: the stop fires on the state of tick 3.
        expect(r.driver.state().tick).toBeGreaterThanOrEqual(3);
        expect(r.driver.state().tick).toBeLessThan(6);
    });
});

/** One 4-tick wait, run again after each end: every stop but a boundary one lands inside a run. */
const plan = () => definePlan({ name: 'ticks-plan', phases: [phase(waitTask, { ticks: 4 })] });

describe('a plan ticks stop', () => {
    test('from the plan start: mid-phase (the external stop) and between phases; phases get no stops of their own', async () => {
        const mid = await simulatePlan(plan(), {
            timeline: [at(50)],
            stops: [parseStop('ticks:2')],
            tickRate: knownTickRate(200),
        });
        expect(mid.result).toMatchObject({ status: 'done', reason: 'reached 2 ticks', tickMs: 200 });
        expect(mid.events.find(e => e.type === 'start')).toMatchObject({ tickMs: 200 });
        expect(mid.runs[0]!.result.reason).toBe('reached 2 ticks');
        const start = mid.runs[0]!.events.find(e => e.type === 'start') as { stops: unknown[] };
        expect(start.stops).toEqual([]);

        // 4-tick phases: a stop at 6 lands in the second phase's run, 4 + 2.
        const across = await simulatePlan(plan(), { timeline: [at(50)], stops: [parseStop('ticks:6')] });
        expect(across.result).toMatchObject({ status: 'done', reason: 'reached 6 ticks' });
        expect(across.runs.length).toBeGreaterThanOrEqual(2);

        // Reached at the boundary: the plan stops with no further phase.
        const between = await simulatePlan(plan(), { timeline: [at(50)], stops: [parseStop('ticks:4')] });
        expect(between.result).toMatchObject({ status: 'done', reason: 'reached 4 ticks' });
    });

    test('a client counter restart does not rewind the plan', async () => {
        const line = [200, 201, 202, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(at);
        const r = await simulatePlan(plan(), { timeline: line, stops: [parseStop('ticks:5')] });
        expect(r.result).toMatchObject({ status: 'done', reason: 'reached 5 ticks' });
        expect(r.driver.state().tick).toBeLessThan(8);
    });

    test('measured after the start: the plan log gets a tick-rate event and its result the rate', async () => {
        const late = lateRate();
        queueMicrotask(() => late.resolve({ tickMs: 200 }));
        const r = await simulatePlan(plan(), {
            timeline: [at(0)],
            stops: [parseStop('ticks:2')],
            tickRate: late.source,
        });
        expect(r.events.find(e => e.type === 'start')).not.toHaveProperty('tickMs');
        expect(logTickMs(r.events as { type: string; tickMs?: unknown }[])).toBe(200);
        expect(r.result.tickMs).toBe(200);
    });
});

describe('ticks stop', () => {
    test('parses, formats and fires on game ticks', () => {
        const stop = parseStop('ticks:750');
        expect(formatStop(stop)).toBe('ticks:750');
        const w = world().build();
        expect(checkStops([stop], w, {}, 0, 749)).toBeNull();
        expect(checkStops([stop], w, {}, 0, 750)).toBe('reached 750 ticks');
        expect(() => parseStop('ticks:1:2')).toThrow();
    });
});

const events = (tickMs?: number, late?: number): LogEvent[] => [
    {
        t: 0,
        type: 'start',
        plan: 'p',
        phases: [{ phase: 'a', task: 'woodcutting' }],
        ...(tickMs && { tickMs }),
    },
    ...(late ? [{ t: 500, type: 'tick-rate', tickMs: late }] : []),
    { t: 1000, type: 'select', progress: 'x' },
];

describe('watchdog thresholds are game time', () => {
    const now = STALL_MS * 0.6 + 1000;
    test('30 game minutes is 15 wall minutes at 200 ms', () => {
        expect(check({ events: events(), now }).some(f => f.signal === 'stall')).toBe(false);
        expect(check({ events: events(200), now }).some(f => f.signal === 'stall')).toBe(true);
        // measured after the start: the tick-rate event says the same
        expect(check({ events: events(undefined, 200), now }).some(f => f.signal === 'stall')).toBe(true);
    });
});
