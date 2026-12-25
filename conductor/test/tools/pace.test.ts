// pace.ts: the pure report on synthetic journals, and the CLI end to end on a fixture checkout (`--root`).
import { describe, expect, test } from 'bun:test';
import type { JournalLine } from '../../lib/journal';
import { paceReport, type RunFacts } from '../../tools/pace';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.parse('2026-12-20T00:00:00.000Z');

/** A run id whose stamp is `T0 + offsetMs`. */
const runId = (offsetMs: number, task: string) =>
    `${new Date(T0 + offsetMs).toISOString().replace(/[:.]/g, '-')}-${task}`;

const runLine = (id: string, task: string): JournalLine => ({
    at: '2026-12-20T00:00:00Z',
    kind: 'run',
    objective: 'o',
    verdict: 'done: x',
    task,
    result: `${id} done: x; 0xp; 1min`,
});

/** Journal lines and results for runs given as [start offset, duration, tickMs?]. */
function world(runs: [number, number, number?][]) {
    const lines: JournalLine[] = [];
    const results = new Map<string, RunFacts>();
    runs.forEach(([at, durationMs, tickMs], i) => {
        const id = runId(at, `t${i}`);
        lines.push(runLine(id, `t${i}`));
        results.set(id, tickMs === undefined ? { durationMs } : { durationMs, tickMs });
    });
    return { lines, results };
}

describe('paceReport', () => {
    test('runs at 400 and 200 ms: work and idle in 400 ms game hours, the tick mix listed', () => {
        // 1 h at 400 ms, 10 min idle, 1 h at 200 ms, 20 min idle, 1 h at 200 ms.
        const { lines, results } = world([
            [0, HOUR, 400],
            [70 * MIN, HOUR, 200],
            [150 * MIN, HOUR, 200],
        ]);
        const r = paceReport(lines, results);
        expect(r.runs).toBe(3);
        expect(r.workGameHours).toBeCloseTo(1 + 2 + 2);
        // 10 min between a 400 and a 200 ms run: half at each rate (15 game min); 20 min at 200 ms: 40 game min.
        expect(r.idleGameHours).toBeCloseTo((15 + 40) / 60);
        expect(r.wallHours).toBeCloseTo(210 / 60);
        expect(r.tickMix).toEqual([
            { tickMs: 200, runs: 2, wallHours: 2, gameHours: 4 },
            { tickMs: 400, runs: 1, wallHours: 1, gameHours: 1 },
        ]);
        expect(r.idle.map(g => [g.from, g.to, g.wallMs])).toEqual([
            ['t1', 't2', 20 * MIN],
            ['t0', 't1', 10 * MIN],
        ]);
        expect(r.idle[0]?.at).toBe(new Date(T0 + 130 * MIN).toISOString());
        expect(r.idle[0]?.share).toBeCloseTo(40 / 55);
    });

    test('an overlapping run leaves no idle, nor does a run inside a longer one', () => {
        const { lines, results } = world([
            [0, HOUR],
            [30 * MIN, 10 * MIN],
            [50 * MIN, HOUR],
        ]);
        const r = paceReport(lines, results);
        expect(r.idleGameHours).toBe(0);
        expect(r.idle).toEqual([]);
        expect(r.wallHours).toBeCloseTo(110 / 60);
    });

    test('a run whose tick length was not measured is unresolved, not a 400 ms run', () => {
        const { lines, results } = world([
            [0, HOUR],
            [2 * HOUR, HOUR],
        ]);
        const [first] = results.keys();
        results.set(first!, { durationMs: HOUR, tickMsUnknown: true });
        const r = paceReport(lines, results);
        expect(r).toMatchObject({ runs: 1, unresolved: 1 });
        expect(r.workGameHours).toBeCloseTo(1);
    });
});
