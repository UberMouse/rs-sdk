import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DangerSample } from '../../lib/danger-watch';
import { bankedMeals, RESTING_TICKS } from '../../lib/rest-watch';
import type { LogEvent } from '../../lib/run-logs';
import { IDLE_MS } from '../../lib/run-signals';
import { check } from '../../lib/run-watchdog';

const start: LogEvent = { t: 0, type: 'start', plan: 'p', tickMs: 400, phases: [{ phase: 'walk', task: 'travel' }] };
const begun: LogEvent = { t: 0, type: 'phase-start', phase: 'walk', runId: 'r', tick: 100, pos: { x: 1, z: 1 } };
/** The walk's reports, 75 ticks apart; the bot stands where it began. */
const reports = (steps: Record<string, number>[], pack: object[] = []): LogEvent[] => [
    { t: 0, type: 'start', params: { to: { x: 400, z: 1 } } },
    ...steps.map((stepRuns, i) => ({
        t: (i + 1) * 30_000,
        type: 'progress',
        stepRuns,
        gained: '',
        inventory: pack[i] ?? {},
        tick: 100 + (i + 1) * 75,
        pos: { x: 1, z: 1, level: 0 },
    })),
];
const guard = (n: number) => Array.from({ length: n }, (_, i) => ({ 'interrupt:low-hp': 15 * (i + 1) }));
const sample = (tick: number, inCombat = false): DangerSample => ({
    t: (tick - 100) * 400,
    tick,
    hp: 43,
    maxHp: 99,
    inCombat,
    noFood: true,
    poisoned: false,
    x: 1,
    z: 1,
});
const find = (phaseEvents: LogEvent[], more = {}) =>
    check({ events: [start, begun], phaseEvents, now: phaseEvents.at(-1)!.t, ...more }).filter(
        f => f.signal !== 'stall',
    );

test('a bot that stands on the low-HP guard is said to rest, with its HP and the food it could fetch', () => {
    const found = find(reports(guard(3)), { danger: [sample(100), sample(325)], bankFood: 69 });
    expect(found.map(f => [f.signal, f.evidence])).toEqual([
        ['resting', 'walk has stood still for 225 ticks, resting at 43 of 99 HP; food in the bank: 69'],
    ]);
    expect(find(reports(guard(3)))[0]!.evidence).toEndWith('resting at low HP; food in the bank: not known');
});
test('it is said once a rest, and not before its time', () => {
    expect(find(reports(guard(9)))[0]!.key).toBe(find(reports(guard(3)))[0]!.key);
    expect(75 * 2).toBeLessThan(RESTING_TICKS);
    expect(find(reports(guard(2)))).toEqual([]);
});
test('a bot that rests is said to be on no detour besides, one that walks as slowly is; nor is a silent log hidden', () => {
    const last = 30_000 * 5;
    // on a way that should take 200 ticks
    const signals = (steps: Record<string, number>[], quiet: number) =>
        find(reports(steps), { now: last + quiet, estimate: () => 200 }).map(f => f.signal);
    const walk = guard(5).map((_, i) => ({ walk: i + 1 }));
    expect(signals(guard(5), 0)).toEqual(['resting']);
    expect(signals(walk, 0)).toEqual(['detour']);
    expect(signals(guard(5), IDLE_MS)).toEqual(['idle', 'resting', 'detour']);
});
const after = (later: number) => find(reports(guard(3)), { now: 90_000 + later }).map(f => f.signal);

test('while it reports, a rest is no detour; once its log is silent the silence is said too', () => {
    expect(after(IDLE_MS - 1)).toEqual(['resting']);
    expect(after(IDLE_MS)).toEqual(expect.arrayContaining(['resting', 'idle']));
});
const none = (events: LogEvent[], more = {}) =>
    expect(find(events, more).filter(f => f.signal === 'resting')).toEqual([]);

test('a guard that eats, works on or fights is no rest', () => {
    none(reports(guard(3), [{ Tuna: 3 }, { Tuna: 2 }, { Tuna: 1 }]));
    none(reports(guard(3).map((s, i) => ({ ...s, walk: i }))));
    none(reports(guard(3)), { danger: [sample(200, true), sample(300, true)] });
});
test('the food of the bank record is counted, kinds together', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'bank-')), 'bank.json');
    expect(bankedMeals(file, () => true)).toBeUndefined();
    writeFileSync(
        file,
        JSON.stringify({
            counts: [
                ['Tuna', 69],
                ['Coins', 500],
                ['Shark', 2],
                ['Trout', 12],
            ],
        }),
    );
    expect(bankedMeals(file, () => true)).toBe(83);
    // ten Trout are Tenzing's until Death Plateau is done
    expect(bankedMeals(file, () => false)).toBe(73);
});
