import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, parseNdjson, SIGNALS, type Finding, type LogEvent } from '../../lib/run-watchdog';
import {
    CROWDED_TILES,
    playersNear,
    RATE_MIN_PCT,
    RATE_WINDOW_TICKS,
    rateFindings,
    type MethodRate,
} from '../../lib/run-rate';

// Trimmed progress events of the combat phase of conductor4's prayer-99 run (2026-12-21T09-40Z), 29 and 30 events:
// the first 4,500 game ticks (Conductor4w3 stood 2-6 tiles away; the log has no `players` field, so each event carries
// the nearest players of the tick log at its tick) and 4,500 ticks from tick 48,100, after the worker left.
const DIR = join(import.meta.dir, '../fixtures/watchdog-rate');
const load = (name: string) => parseNdjson(readFileSync(join(DIR, name), 'utf8'));
const crowded = load('combat-crowded.ndjson');
const alone = load('combat-alone.ndjson');

// prayer-99's method has no `measured` entry yet; the notes say ~239k Prayer/h, which the test uses.
const RATE: MethodRate = { method: 'baby-blue-dragons-taverley', skill: 'Prayer', xpPerHour: 239_000 };
const RUN = '2026-12-21T09-42-25-052Z-combat';

const planLog = (phaseStart: number): LogEvent[] => [
    {
        t: phaseStart - 1000,
        type: 'start',
        plan: 'prayer-99',
        bot: 'conductor4',
        method: RATE.method,
        phases: [{ phase: 'fight-strength', task: 'combat', params: {} }],
        stops: [],
    },
    { t: phaseStart, type: 'phase-start', phase: 'fight-strength', index: 0, runId: RUN, logFile: `/x/${RUN}.ndjson` },
];

/** The findings of `check` when the log stood at game tick `upto` of the phase log. */
function at(phase: LogEvent[], upto: number, rate: MethodRate | null = RATE): Finding[] {
    const seen = phase.filter(e => (e.tick as number) <= upto);
    return check({
        events: planLog(phase[0]!.t - 2000),
        phaseEvents: seen,
        now: seen.at(-1)!.t + 1,
        ...(rate && { methodRate: rate }),
    });
}
const signals = (fs: Finding[]) => fs.map(f => f.signal).filter(s => s === 'lowrate' || s === 'crowded');
const first = crowded[0]!.tick as number;

const doubled = (es: LogEvent[]) =>
    es.map(e => ({
        ...e,
        gained: String(e.gained).replace(/Prayer \+(\d+)/, (_, n) => `Prayer +${Number(n) * 2}`),
    }));
const other = (name: string, distance: number) => ({ name, distance, index: 2, x: 1, z: 1 });

describe('lowrate and crowded', () => {
    test('are signals the watchdog prints', () => {
        expect(SIGNALS).toContain('lowrate');
        expect(SIGNALS).toContain('crowded');
    });

    test('the prayer-99 run fires both within its first 15 game minutes, naming the worker', () => {
        // 15 game minutes = 2,250 ticks; two complete 5-minute windows end at the 2nd window's boundary
        const fs = at(crowded, first + 2 * RATE_WINDOW_TICKS + 100);
        expect(signals(fs)).toEqual(['lowrate', 'crowded']);
        const low = fs.find(f => f.signal === 'lowrate')!;
        expect(low.evidence).toContain('Prayer');
        expect(low.evidence).toContain('baby-blue-dragons-taverley');
        const crowd = fs.find(f => f.signal === 'crowded')!;
        expect(crowd.evidence).toContain('Conductor4w3');
        expect(crowd.key).toBe(`crowded:${RUN}`);
    });

    test('is silent before two windows are complete', () => {
        expect(signals(at(crowded, first + RATE_WINDOW_TICKS + 100))).toEqual([]);
    });

    test('after the worker left it still reports the low rate, with no crowded', () => {
        expect(signals(at(alone, 52_000))).toEqual(['lowrate']);
    });

    test('is silent at the measured rate, crowded or not', () => {
        expect(signals(at(doubled(alone), 52_000))).toEqual([]);
        expect(signals(at(doubled(crowded), first + 4 * RATE_WINDOW_TICKS))).toEqual([]);
    });

    test('one low window between good ones is not enough', () => {
        // good, low, good: rate per window 240k, 120k, 240k
        const evs = [0, 1, 2, 3].map(k => ({
            t: 1_000_000 + k * 100_000,
            type: 'progress',
            tick: 1000 + k * RATE_WINDOW_TICKS,
            gained: `Prayer +${[0, 150_000, 225_000, 375_000][k]}`,
        }));
        const out = rateFindings({ plan: 'p', phase: 'x', runId: 'r', rate: RATE, phaseEvents: evs });
        expect(out).toEqual([]);
    });

    test('a phase that never gains the skill is not rated', () => {
        const noXp = alone.map(e => ({ ...e, gained: 'Strength +5' }));
        expect(signals(at(noXp, 52_000))).toEqual([]);
    });

    test('no measured rate, no finding', () => {
        expect(signals(at(crowded, first + 4 * RATE_WINDOW_TICKS, null))).toEqual([]);
    });

    test('the line matches the monitor grep once its names are added', () => {
        const line = `WATCHDOG conductor4 lowrate prayer-99 ${at(alone, 52_000).find(f => f.signal === 'lowrate')!.evidence}`;
        expect(line).toMatch(/^WATCHDOG \S+ (loop|stall|idle|overrun|starved|detour|lowrate|crowded) \S+ .+$/);
        expect(RATE_MIN_PCT).toBe(70);
    });

    test('the engine records only players within the crowded distance, by name and distance', () => {
        expect(playersNear([other('Near', 3), other('Edge', CROWDED_TILES), other('Far', CROWDED_TILES + 1)])).toEqual([
            { name: 'Near', distance: 3 },
            { name: 'Edge', distance: CROWDED_TILES },
        ]);
        expect(playersNear([])).toEqual([]);
    });
});
