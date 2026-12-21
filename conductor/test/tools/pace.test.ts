// pace.ts: the pure report on synthetic journals, and the CLI end to end on a fixture checkout (`--root`).
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import type { JournalLine } from '../../lib/journal';
import { paceReport, type RunFacts, runIdStart } from '../../tools/pace';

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

    test('a run with no tickMs is a 400 ms run', () => {
        const { lines, results } = world([
            [0, HOUR],
            [2 * HOUR, HOUR],
        ]);
        const r = paceReport(lines, results);
        expect(r.workGameHours).toBeCloseTo(2);
        expect(r.idleGameHours).toBeCloseTo(1);
        expect(r.tickMix).toEqual([{ tickMs: 400, runs: 2, wallHours: 2, gameHours: 2 }]);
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

    test('other kinds are ignored, a run journaled twice counts once, unresolved run lines (a non-string result too) are counted apart', () => {
        const { lines, results } = world([[0, HOUR]]);
        const first = lines[0] as JournalLine;
        const r = paceReport(
            [
                ...lines,
                { ...first, kind: 'retro' },
                { ...first, kind: 'author', result: first.result },
                { ...first, verdict: 'error: killed by conductor' },
                runLine(runId(5 * HOUR, 'elsewhere'), 'other-bot'),
                { ...first, result: 'no id here' },
                // A hand-written line the type does not promise: read from disk, it is only cast.
                { ...first, result: 42 } as unknown as JournalLine,
            ],
            results,
        );
        expect(r.runs).toBe(1);
        expect(r.workGameHours).toBeCloseTo(1);
        expect(r.unresolved).toBe(3);
    });

    test('since leaves out runs that started before it', () => {
        const { lines, results } = world([
            [0, HOUR],
            [2 * HOUR, HOUR],
        ]);
        const r = paceReport(lines, results, { since: T0 + HOUR });
        expect(r.runs).toBe(1);
        expect(r.idle).toEqual([]);
    });

    test('an empty journal is all zeros', () => {
        expect(paceReport([], new Map())).toEqual({
            runs: 0,
            workGameHours: 0,
            idleGameHours: 0,
            wallHours: 0,
            idle: [],
            tickMix: [],
            unresolved: 0,
        });
    });

    test('runIdStart reads the stamp of a run id', () => {
        expect(runIdStart('2026-12-20T01-50-02-971Z-plan-melee-chickens')).toBe(Date.parse('2026-12-20T01:50:02.971Z'));
        expect(runIdStart('plan-melee-chickens')).toBeUndefined();
    });
});

/** pace.ts run as the CLI. */
function runPace(...args: string[]) {
    const p = Bun.spawnSync(['bun', join(REPO_ROOT, 'conductor/tools/pace.ts'), ...args], {
        stdout: 'pipe',
        stderr: 'pipe',
    });
    return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

/** A run log holding only its result event. */
const resultLog = (durationMs: number, tickMs?: number) =>
    JSON.stringify({ t: 0, type: 'result', task: 'x', status: 'done', reason: 'r', durationMs, tickMs }) + '\n';

describe('pace.ts CLI', () => {
    const BOT = 'tbot';
    const root = mkdtempSync(join(tmpdir(), 'pace-'));
    afterAll(() => rmSync(root, { recursive: true, force: true }));

    test('reads the journal and the run results of a checkout', () => {
        const dir = join(root, 'conductor/runs', BOT);
        mkdirSync(dir, { recursive: true });
        mkdirSync(join(root, '.durable-state'), { recursive: true });
        const a = runId(0, 'plan-a');
        const b = runId(90 * MIN, 'plan-b');
        writeFileSync(join(dir, `${a}.ndjson`), resultLog(HOUR));
        writeFileSync(join(dir, `${b}.ndjson`), resultLog(HOUR, 200));
        const journal = [runLine(a, 'plan:a'), { kind: 'retro' }, { kind: 'run', result: 7 }, runLine(b, 'plan:b')];
        writeFileSync(
            join(root, '.durable-state/journal.jsonl'),
            journal.map(l => JSON.stringify(l)).join('\n') + '\n',
        );

        const r = runPace(BOT, '--root', root, '--json');
        expect(r.code).toBe(0);
        const report = JSON.parse(r.out);
        expect(report.workGameHours).toBeCloseTo(3);
        // 30 min between a 400 and a 200 ms run.
        expect(report.idleGameHours).toBeCloseTo(0.75);
        expect(report.idle[0]).toMatchObject({ from: 'plan:a', to: 'plan:b' });

        const text = runPace(BOT, '--root', root).out;
        expect(text).toContain('work: 3.00 h game');
        expect(text).toContain('idle: 0.75 h game');
        expect(text).toContain('wall: 2.50 h');
        expect(text).toContain('plan:a -> plan:b');
        expect(text).toContain('1 run lines unresolved (no result or tick length): idle may include these runs');
    });

    test('no journal prints zeros', () => {
        const r = runPace(BOT, '--root', join(root, 'nowhere'));
        expect(r.code).toBe(0);
        expect(r.out).toContain('runs: 0');
        expect(r.out).toContain('work: 0.00 h game');
    });

    test('a bad flag is a usage error', () => {
        expect(runPace(BOT, '--since', 'nope').code).toBe(2);
    });
});
