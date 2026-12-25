// failure-patterns.ts: how a run is classed, the window sums, and the CLI end to end on a fixture checkout (`--root`).
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRuns, type Run, tailResult, tallyWindow } from '../../tools/failure-patterns';

const T0 = Date.parse('2026-12-21T00:00:00.000Z');
const MIN = 60_000;

const run = (over: Partial<Run> = {}): Run => ({
    bot: 'b',
    plan: false,
    start: T0,
    status: 'failed',
    reason: 'x',
    durationMs: MIN,
    ticks: 300,
    xp: 0,
    ...over,
});

describe('tallyWindow', () => {
    test('lost ticks are the run without XP plus the wait for the next, capped; phase runs count apart', () => {
        const runs = [
            run({ reason: 'No path' }),
            // Starts 4 min after the first ended: 600 ticks of waiting.
            run({ start: T0 + 5 * MIN, reason: 'No path', xp: 5 }),
            // Two hours later: the wait before it is capped at 30 min (4500 ticks).
            run({ start: T0 + 125 * MIN, status: 'done' }),
            run({ start: T0 + MIN, partOf: 'p', reason: 'No path' }),
        ];
        const w = tallyWindow(runs);
        expect(w.habits.reach).toEqual({ stops: 2, lost: 300 + 600 + 4500, phaseFails: 1 });
        expect(w.ticks).toBe(900);
        expect(w.runs).toBe(4);
    });
});

const stamp = (offsetMs: number) => new Date(T0 + offsetMs).toISOString().replace(/[:.]/g, '-');
const result = (over: object) => ({
    type: 'result',
    status: 'failed',
    reason: 'No path',
    durationMs: 40_000,
    tickMs: 400,
    xpGained: {},
    ...over,
});

describe('logs', () => {
    const root = mkdtempSync(join(tmpdir(), 'failure-patterns-'));
    afterAll(() => rmSync(root, { recursive: true, force: true }));
    const write = (dir: string, name: string, ...events: object[]) => {
        mkdirSync(join(root, dir), { recursive: true });
        writeFileSync(join(root, dir, name), events.map(e => JSON.stringify(e) + '\n').join(''));
        return join(root, dir, name);
    };
    const log = `${stamp(0)}-travel.ndjson`;
    write('conductor/runs/bot1', log, result({ code: 'preflight', partOf: 'p' }));
    // The same log copied into a worktree counts once; an integration bot's never does.
    write('.claude/worktrees/w/conductor/runs/bot1', log, result({}));
    write('conductor/runs/it0123456789', log, result({}));
    write('.durable-state/worktree-runs/wt/bot2', `${stamp(MIN)}-plan-q.ndjson`, { type: 'start' });

    test('loadRuns reads every checkout once, and a log with no result as noresult', () => {
        const runs = loadRuns(root).sort((a, b) => a.start - b.start);
        expect(runs.map(r => [r.bot, r.plan, r.status, r.ticks, r.code, r.partOf])).toEqual([
            ['bot1', false, 'failed', 100, 'preflight', 'p'],
            ['bot2', true, 'noresult', 0, undefined, undefined],
        ]);
    });

    test('tailResult finds a result line longer than its first read, with a line after it', () => {
        const big = 'x'.repeat(600_000);
        const file = write('tail', 'a.ndjson', { type: 'log', msg: big }, result({ reason: big }), {
            type: 'route-end',
        });
        expect(tailResult(file)?.reason).toBe(big);
    });
});
