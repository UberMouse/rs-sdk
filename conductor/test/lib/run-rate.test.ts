import { type LogEvent, parseEvents } from '../../lib/run-logs';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, SIGNALS, type Finding } from '../../lib/run-watchdog';
import { CROWDED_TILES, playersNear, RATE_MIN_PCT, RATE_WINDOW_TICKS, rateFindings } from '../../lib/run-rate';
import { methodRateOf } from '../../lib/method-rate';

// Trimmed progress events of the combat phase of conductor4's prayer-99 run (2026-12-21T09-40Z), 29 and 30 events:
// the first 4,500 game ticks (Conductor4w3 stood 2-6 tiles away; the log has no `players` field, so each event carries
// the nearest players of the tick log at its tick) and 4,500 ticks from tick 48,100, after the worker left.
const DIR = join(import.meta.dir, '../fixtures/watchdog-rate');
const load = (name: string) => parseEvents(readFileSync(join(DIR, name), 'utf8'));
const crowded = load('combat-crowded.ndjson');
const alone = load('combat-alone.ndjson');

// The real measured entry of prayer-99's method (wiki/world/methods.ts): Prayer 122,134/h. The run itself gained a flat
// ~130k Prayer per GAME hour, so the fixtures below sit just above the rate; the lowrate tests slow a copy of them.
const RATE = methodRateOf('baby-blue-dragons-taverley', 'prayer')!;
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
function at(phase: LogEvent[], upto: number, rate: typeof RATE | null = RATE): Finding[] {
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

/** A copy of the events with its Prayer gains scaled by `k` (the run's rate times `k`). */
const scaled = (es: LogEvent[], k: number) =>
    es.map(e => ({
        ...e,
        gained: String(e.gained).replace(/Prayer \+(\d+)/, (_, n) => `Prayer +${Math.round(Number(n) * k)}`),
    }));
const slowed = (es: LogEvent[]) => scaled(es, 0.5);
const other = (name: string, distance: number) => ({ name, distance, index: 2, x: 1, z: 1 });

describe('methodRateOf', () => {
    test('is the measured rate, the skill spelled as the progress events spell it', () => {
        expect(RATE).toEqual({ method: 'baby-blue-dragons-taverley', skill: 'Prayer', xpPerHour: 122_134 });
    });

    test('is the best measured figure of the method in its own skill (not Strength, the larger one)', () => {
        expect(RATE.xpPerHour).toBeLessThan(903_123);
        expect(RATE.skill).toBe('Prayer');
    });

    test("the method's own skill is the default: Attack has no measured rate here, so none", () => {
        expect(methodRateOf('baby-blue-dragons-taverley')).toBeUndefined();
        expect(methodRateOf('baby-blue-dragons-taverley', 'strength')).toEqual({
            method: 'baby-blue-dragons-taverley',
            skill: 'Strength',
            xpPerHour: 903_123,
        });
    });

    test('takes the best figure over several measured entries, the skill capitalised', () => {
        expect(methodRateOf('knight-ardougne-pickpocket')).toEqual({
            method: 'knight-ardougne-pickpocket',
            skill: 'Thieving',
            xpPerHour: 3_711_068,
        });
    });

    test('an unknown id, an unmeasured method or no id gives undefined', () => {
        expect(methodRateOf('no-such-method')).toBeUndefined();
        expect(methodRateOf(undefined)).toBeUndefined();
        expect(methodRateOf('baby-blue-dragons-taverley-ranged')).toBeUndefined();
    });
});

const run = (gains: number[]) =>
    rateFindings({
        plan: 'p',
        phase: 'x',
        runId: 'r',
        rate: RATE,
        phaseEvents: gains.map((g, k) => ({
            t: 1_000_000 + k * 100_000,
            type: 'progress',
            tick: 1000 + k * RATE_WINDOW_TICKS,
            gained: `Prayer +${g}`,
        })),
    });
const ev = (tick: number, g: number) => ({ t: tick, type: 'progress', tick, gained: `Prayer +${g}` });

describe('lowrate and crowded', () => {
    test('are signals the watchdog prints', () => {
        expect(SIGNALS).toContain('lowrate');
        expect(SIGNALS).toContain('crowded');
    });

    test('the real prayer-99 run (~130k/game hour) is above the line: no lowrate, crowded or not', () => {
        expect(RATE.xpPerHour * (RATE_MIN_PCT / 100)).toBeLessThan(130_000);
        expect(signals(at(crowded, first + 4 * RATE_WINDOW_TICKS))).toEqual([]);
        expect(signals(at(alone, 52_000))).toEqual([]);
    });

    test('a half-speed copy of the crowded run fires both within 2 windows, counting the worker and never naming it', () => {
        const fs = at(slowed(crowded), first + 2 * RATE_WINDOW_TICKS + 100);
        expect(signals(fs)).toEqual(['lowrate', 'crowded']);
        const low = fs.find(f => f.signal === 'lowrate')!;
        expect(low.evidence).toContain('Prayer');
        expect(low.evidence).toContain('baby-blue-dragons-taverley');
        const crowd = fs.find(f => f.signal === 'crowded')!;
        expect(crowd.evidence).toContain('1 other player within');
        expect(JSON.stringify(fs)).not.toContain('Conductor4w3');
        expect(crowd.key).toBe(`crowded:${RUN}`);
    });

    test('is silent before two windows are complete', () => {
        expect(signals(at(slowed(crowded), first + RATE_WINDOW_TICKS + 100))).toEqual([]);
    });

    test('after the worker left a slowed run still reports the low rate, with no crowded', () => {
        expect(signals(at(slowed(alone), 52_000))).toEqual(['lowrate']);
    });

    test('is silent for a faster copy, fires for one slowed under the line', () => {
        expect(signals(at(scaled(alone, 1.5), 52_000))).toEqual([]);
        expect(signals(at(scaled(alone, 0.6), 52_000))).toEqual(['lowrate']); // ~70k/h, under 85.5k
    });

    test('one low window between good ones is not enough', () => {
        // the line is 85.5k/h = 7,124 per window: good, low, good
        expect(run([0, 12_000, 15_000, 27_000])).toEqual([]);
        expect(run([0, 12_000, 15_000, 18_000]).map(f => f.signal)).toEqual(['lowrate']);
    });

    test('a gap in the log longer than a window is no evidence: the windows must be real and back to back', () => {
        // low window, then 3 windows with no event, then one low window: the last two windows are a gap and a low one
        const phaseEvents = [
            ev(1000, 0),
            ev(1000 + RATE_WINDOW_TICKS, 3_000),
            ev(1000 + 4 * RATE_WINDOW_TICKS, 6_000),
            ev(1000 + 5 * RATE_WINDOW_TICKS, 9_000),
        ];
        expect(rateFindings({ plan: 'p', phase: 'x', runId: 'r', rate: RATE, phaseEvents })).toEqual([]);
        // without the gap the same low windows fire
        const dense = [0, 1, 2].map(k => ev(1000 + k * RATE_WINDOW_TICKS, k * 3_000));
        expect(rateFindings({ plan: 'p', phase: 'x', runId: 'r', rate: RATE, phaseEvents: dense })).toHaveLength(1);
    });

    test('a phase that never gains the skill is not rated', () => {
        const noXp = slowed(alone).map(e => ({ ...e, gained: 'Strength +5' }));
        expect(signals(at(noXp, 52_000))).toEqual([]);
    });

    test("on a route's leg the pace alone judges, not the method's rate beside it", () => {
        const phaseEvents = slowed(crowded);
        const on = (leg?: string) =>
            check({
                events: planLog(phaseEvents[0]!.t - 2000),
                phaseEvents,
                now: phaseEvents.at(-1)!.t + 1,
                methodRate: RATE,
                pace: { ...(leg && { leg }), reference: { legs: {}, kinds: {} } },
            })
                .filter(f => /^(lowrate|crowded)$/.test(f.signal))
                .map(f => f.key.split(':').slice(0, 2).join(':'));
        expect(on()).toEqual([`lowrate:${RUN}`, `crowded:${RUN}`]);
        expect(on('some-leg')).toEqual(['lowrate:some-leg']);
    });

    test('no measured rate, no finding', () => {
        expect(signals(at(slowed(crowded), first + 4 * RATE_WINDOW_TICKS, null))).toEqual([]);
    });

    test('the line matches the monitor grep once its names are added', () => {
        const line = `WATCHDOG conductor4 lowrate prayer-99 ${at(slowed(alone), 52_000).find(f => f.signal === 'lowrate')!.evidence}`;
        expect(line).toMatch(
            /^WATCHDOG \S+ (loop|stall|idle|overrun|short-trip|unmeasured|detour|lowrate|crowded|visible-not-taken|danger) \S+ .+$/,
        );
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
