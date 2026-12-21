import { describe, expect, test } from 'bun:test';
import type { LogEvent } from '../../lib/run-watchdog';
import {
    addRun,
    emptyShare,
    kindOf,
    resultOf,
    runTicks,
    shareOfLog,
    travelBoundPhase,
    travelBoundPlan,
} from '../../lib/time-share';

describe('kindOf', () => {
    test('walking tasks are travel even when a shortcut gave XP on the way', () => {
        expect(kindOf('travel', 'done', { Agility: 313 })).toBe('travel');
    });
    test('bank and shop are bank', () => {
        expect(kindOf('bank', 'done', {})).toBe('bank');
        expect(kindOf('shop', 'failed', {})).toBe('bank');
    });
    test('wait is idle, and so is a failed run that earned nothing', () => {
        expect(kindOf('wait', 'done', {})).toBe('idle');
        expect(kindOf('woodcutting', 'stuck', {})).toBe('idle');
    });
    test('a task that did its work is work, with XP or without (a quest step)', () => {
        expect(kindOf('woodcutting', 'done', { Woodcutting: 5 })).toBe('work');
        expect(kindOf('talk', 'done', {})).toBe('work');
        expect(kindOf('combat', 'failed', { Attack: 40 })).toBe('work');
    });
});

describe('resultOf', () => {
    test('adds up, counts the gap as idle and gives percentages', () => {
        const s = emptyShare();
        addRun(s, { task: 'woodcutting', status: 'done', xpGained: { Woodcutting: 1 }, ticks: 300 });
        addRun(s, { task: 'travel', status: 'done', xpGained: {}, ticks: 100 });
        const r = resultOf(s, 100);
        expect(r).toEqual({
            work: 300,
            travel: 100,
            bank: 0,
            idle: 100,
            total: 500,
            pct: { work: 60, travel: 20, bank: 0, idle: 20 },
        });
    });
    test('an empty plan has zero percentages, not NaN', () => {
        expect(resultOf(emptyShare()).pct).toEqual({ work: 0, travel: 0, bank: 0, idle: 0 });
    });
    test('travel-bound shows only when travel and bank are most of a plan that ran long enough', () => {
        expect(resultOf({ work: 100, travel: 400, bank: 0, idle: 0 }).travelBound).toBe(true);
        expect(resultOf({ work: 400, travel: 100, bank: 0, idle: 0 }).travelBound).toBeUndefined();
        expect(travelBoundPlan({ work: 10, travel: 50, bank: 0, idle: 0 })).toBe(false);
    });
});

const share = (travel: number, bank: number) => ({ work: 0, travel, bank, idle: 0 });

describe('travelBoundPhase', () => {
    test('one long walk is the plan travel bound', () => {
        expect(travelBoundPhase({ runs: 1, share: share(0, 689) }, 3436)).toBe(true);
    });
    test('many short bank trips of a loop are not', () => {
        expect(travelBoundPhase({ runs: 85, share: share(0, 3400) }, 23093)).toBe(false);
    });
    test('short visits that are most of the plan are', () => {
        expect(travelBoundPhase({ runs: 40, share: share(0, 1400) }, 2000)).toBe(true);
    });
    test('a work phase never is', () => {
        expect(travelBoundPhase({ runs: 1, share: { work: 5000, travel: 0, bank: 0, idle: 0 } }, 5000)).toBe(false);
    });
});

const end = (phase: string, over: Record<string, unknown>): LogEvent => ({
    t: 1,
    type: 'phase-end',
    phase,
    status: 'done',
    xpGained: {},
    ...over,
});

describe('shareOfLog', () => {
    const start: LogEvent = {
        t: 0,
        type: 'start',
        plan: 'p',
        tickMs: 200,
        phases: [
            { phase: 'go', task: 'travel' },
            { phase: 'chop', task: 'woodcutting' },
        ],
    };
    test('uses the ticks a phase-end carries, never its wall-clock duration', () => {
        // a VM suspend: 5 hours of wall time for 96 ticks
        const r = shareOfLog([start, end('go', { ticks: 96, durationMs: 18_245_550 })]);
        expect(r.exact).toBe(true);
        expect(r.total.travel).toBe(96);
    });
    test('an old log falls back to its duration over the tick length, and says it is inexact', () => {
        const r = shareOfLog([start, end('chop', { durationMs: 2000, xpGained: { Woodcutting: 9 } })]);
        expect(r.exact).toBe(false);
        expect(r.total.work).toBe(10);
        expect(runTicks({ t: 0, type: 'phase-end', durationMs: 800 }, 400)).toBe(2);
    });
    test('splits by phase, with the phase runs summed', () => {
        const r = shareOfLog([
            start,
            end('chop', { ticks: 700, xpGained: { Woodcutting: 9 } }),
            end('go', { ticks: 600 }),
            end('chop', { ticks: 300, xpGained: { Woodcutting: 4 } }),
        ]);
        expect(r.phases.map(p => [p.phase, p.runs, p.ticks])).toEqual([
            ['chop', 2, 1000],
            ['go', 1, 600],
        ]);
        expect(r.phases.find(p => p.phase === 'go')?.travelBound).toBe(true);
        expect(r.phases.find(p => p.phase === 'chop')?.travelBound).toBe(false);
        expect(r.total.pct.work).toBe(62.5);
    });
});
