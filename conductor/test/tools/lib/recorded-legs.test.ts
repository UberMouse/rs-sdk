import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RECORDING_VERSION, type Rec, type Recording } from '../../../core/drivers/recording';
import { LONG_LEG_TICKS, type LegEstimator, type Sample } from '../../../lib/detour';
import type { LogEvent } from '../../../lib/run-watchdog';
import { planReport, recordedRun, SAMPLE_EVERY_TICKS } from '../../../tools/lib/recorded-legs';

const FIX = JSON.parse(readFileSync(join(import.meta.dir, '../../fixtures/zanaris-walk.json'), 'utf8')) as {
    destination: { x: number; z: number; level: number; tolerance: number };
    samples: Sample[];
};

/** A recording with one state a tick along the fixture's samples (straight between them). */
function recordingOf(samples: Sample[]): Recording {
    const records: Rec[] = [];
    for (let i = 0; i + 1 < samples.length; i++) {
        const a = samples[i]!;
        const b = samples[i + 1]!;
        for (let t = a.tick; t < b.tick; t++) {
            const f = (t - a.tick) / (b.tick - a.tick);
            records.push({
                k: 'p',
                d: {
                    tick: t,
                    player: {
                        worldX: Math.round(a.x + (b.x - a.x) * f),
                        worldZ: Math.round(a.z + (b.z - a.z) * f),
                        level: 0,
                    },
                },
            });
        }
    }
    const last = samples.at(-1)!;
    records.push({ k: 'p', d: { tick: last.tick, player: { worldX: last.x, worldZ: last.z, level: last.level } } });
    return {
        header: { k: 'h', v: RECORDING_VERSION, run: {} as never, at: 0 },
        records,
        truncated: false,
    };
}

describe('recordedRun', () => {
    test('reads the ticks the run spanned and a sample every SAMPLE_EVERY_TICKS, the last one included', () => {
        const run = recordedRun(recordingOf(FIX.samples));
        expect(run.ticks).toBe(FIX.samples.at(-1)!.tick - FIX.samples[0]!.tick);
        expect(run.samples[0]).toMatchObject({ tick: FIX.samples[0]!.tick });
        expect(run.samples.at(-1)!.tick).toBe(FIX.samples.at(-1)!.tick);
        const gaps = run.samples.slice(1, -1).map((s, i) => s.tick - run.samples[i]!.tick);
        expect(gaps.every(g => g >= SAMPLE_EVERY_TICKS)).toBe(true);
    });
});

describe('planReport', () => {
    const logFile = '/runs/r1-bank.ndjson';
    // an old log: wall durations (a suspended VM: 5 h for the walk) and no ticks on its phase-end
    const events: LogEvent[] = [
        {
            t: 0,
            type: 'start',
            plan: 'slayer-chaeldar',
            bot: 'b',
            tickMs: 180,
            phases: [{ phase: 'restock-zanaris-bank', task: 'bank' }],
        },
        { t: 1, type: 'phase-start', phase: 'restock-zanaris-bank', runId: 'r1', logFile },
        {
            t: 18_245_550,
            type: 'phase-end',
            phase: 'restock-zanaris-bank',
            runId: 'r1',
            status: 'done',
            durationMs: 18_245_550,
            xpGained: {},
        },
    ];
    const io = (estimate: LegEstimator) => ({
        recording: (f: string) => (f === logFile ? recordingOf(FIX.samples) : null),
        phaseParams: () => ({ area: { x: FIX.destination.x, z: FIX.destination.z, radius: 4, level: 0 } }),
        estimate: () => estimate,
    });

    test('counts game ticks from the recording, not the wall clock; a first trip is no detour', () => {
        const r = planReport(
            'plan.ndjson',
            events,
            io(() => undefined),
        );
        expect(r.exact).toBe(true);
        expect(r.total.bank).toBe(689);
        expect(r.total.total).toBe(689);
        expect(r.legs).toHaveLength(1);
        expect(r.legs[0]!.verdict).toBeNull();
        expect(r.phases[0]).toMatchObject({ phase: 'restock-zanaris-bank', runs: 1, ticks: 689, travelBound: true });
    });

    test('a first trip to a far bank is no long leg; the same trip again is', () => {
        const second: LogEvent[] = [
            events[0]!,
            { t: 1, type: 'phase-start', phase: 'restock-zanaris-bank', runId: 'r0', logFile: '/runs/r0-bank.ndjson' },
            {
                t: 2,
                type: 'phase-end',
                phase: 'restock-zanaris-bank',
                runId: 'r0',
                status: 'done',
                ticks: 689,
                xpGained: {},
            },
            ...events.slice(1),
        ];
        const base = io(() => undefined);
        const r = planReport('plan.ndjson', second, {
            ...base,
            recording: () => recordingOf(FIX.samples),
        });
        expect(r.legs.map(l => l.verdict?.kind ?? null)).toEqual([null, 'long']);
        expect(r.legs[1]!.verdict!.elapsed).toBeGreaterThanOrEqual(LONG_LEG_TICKS);
    });

    test('a recording that will not decode counts as a missing one, not a crash', () => {
        const corrupt = { ...recordingOf(FIX.samples), records: [{ k: 'p', d: null }] } as unknown as Recording;
        const r = planReport('plan.ndjson', events, { ...io(() => undefined), recording: () => corrupt });
        expect(r.exact).toBe(false);
        expect(r.legs).toHaveLength(0);
    });

    test('a phase run with no recording falls back to wall time and the report says it is inexact', () => {
        const r = planReport('plan.ndjson', events, { ...io(() => undefined), recording: () => null });
        expect(r.exact).toBe(false);
        expect(r.legs).toHaveLength(0);
    });
});
