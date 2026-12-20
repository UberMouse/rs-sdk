import { describe, expect, test } from 'bun:test';
import {
    BASE_TICK_MS,
    gameHours,
    gameMs,
    measureTickMs,
    tickMsFromSamples,
    tickMsOf,
    wallMs,
} from '../../lib/tick-rate';
import { checkStops, formatStop, parseStop } from '../../lib/stop';
import { check, STALL_MS, type LogEvent } from '../../lib/run-watchdog';
import { world } from '../world';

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

    test('a tick count beats the duration', () => {
        expect(gameHours({ durationMs: 1, tickMs: 200, ticks: 9000 })).toBe(1);
    });

    test('tick length from two samples, to 10 ms', () => {
        expect(tickMsFromSamples({ tick: 100, at: 0 }, { tick: 112, at: 2420 })).toBe(200);
        expect(tickMsFromSamples({ tick: 100, at: 0 }, { tick: 100, at: 2000 })).toBeNull();
    });

    test('measureTickMs times the changes of the tick counter', async () => {
        let t = 0;
        let tick = 50;
        const fetcher = async () => ({
            ok: true,
            json: async () => ({ bots: { a: { inGame: false, tick: 1 }, b: { inGame: true, tick } } }),
        });
        const ms = await measureTickMs('http://x', {
            fetch: fetcher,
            now: () => t,
            sleep: async n => {
                t += n;
                tick = 50 + Math.floor((t + 130) / 200);
            },
            waitMs: 2000,
        });
        expect(ms).toBe(200);
        expect(
            await measureTickMs('http://x', { fetch: async () => ({ ok: false, json: async () => ({}) }) }),
        ).toBeNull();
        expect(
            await measureTickMs('http://x', {
                fetch: async () => {
                    throw new Error('down');
                },
            }),
        ).toBeNull();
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

const events = (tickMs?: number): LogEvent[] => [
    {
        t: 0,
        type: 'start',
        plan: 'p',
        phases: [{ phase: 'a', task: 'woodcutting' }],
        ...(tickMs && { tickMs }),
    },
    { t: 1000, type: 'select', progress: 'x' },
];

describe('watchdog thresholds are game time', () => {
    const now = STALL_MS * 0.6 + 1000;
    test('30 game minutes is 15 wall minutes at 200 ms', () => {
        expect(check({ events: events(), now }).some(f => f.signal === 'stall')).toBe(false);
        expect(check({ events: events(200), now }).some(f => f.signal === 'stall')).toBe(true);
    });
});
