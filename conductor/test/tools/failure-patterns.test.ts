// failure-patterns.ts: how a run is classed, the window sums, and the CLI end to end on a fixture checkout (`--root`).
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import { habitOf, loadRuns, type Run, tailResult, tallyWindow } from '../../tools/failure-patterns';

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

describe('habitOf', () => {
    test('a code that names a habit decides it, whatever the reason says', () => {
        expect(habitOf(run({ code: 'under-attack', reason: 'reworded' }))).toBe('under attack');
        expect(habitOf(run({ code: 'plan-needs', reason: 'still in combat' }))).toBe('assumed account');
        expect(habitOf(run({ code: 'invalid-params', reason: 'preflight: unknown param x' }))).toBeUndefined();
    });

    test('a generic or unknown code leaves it to the reason, as for a log with none', () => {
        expect(habitOf(run({ code: 'preflight', reason: 'preflight: no pickaxe' }))).toBe('assumed account');
        expect(habitOf(run({ reason: 'in combat at (1,2); handle the attacker first' }))).toBe('under attack');
        expect(habitOf(run({ reason: 'walk: No path to (1,2)' }))).toBe('reach');
        expect(habitOf(run({ reason: 'something else' }))).toBe('other');
    });

    test("what other players had is a habit of its own, whatever words of another rule's it holds", () => {
        for (const reason of [
            'fight: 8 in a row went to others or were gone, over 501 ticks (last: Someone else is fighting that.)',
            'jailer: fight: no free reachable Jailer in the area; other players were there',
            'wine: pickup: 3 casts lost their runes to other players, 0 got Wine of zamorak',
            'refused 251 times with no XP or inventory change: "Someone else is fighting that." (last target: Attack Chicken)',
        ])
            expect(habitOf(run({ reason }))).toBe('other players');
        expect(
            habitOf(run({ reason: 'refused 20 times with no XP or inventory change: "I can\'t reach that!"' })),
        ).toBe('effect evidence');
    });

    test('killed runs and bad params are no habit', () => {
        expect(habitOf(run({ reason: 'killed by SIGTERM' }))).toBeUndefined();
        expect(habitOf(run({ status: 'error', reason: 'invalid params: tolerance: too small' }))).toBeUndefined();
    });

    test('a plan that says done short of its until stopped; one that only finished did not', () => {
        const done = { plan: true, status: 'done' };
        expect(habitOf(run({ ...done, reason: 'nothing left to do: a done (x); plan until not met' }))).toBe(
            'quiet end',
        );
        expect(habitOf(run({ ...done, reason: 'nothing left to do: a done (until met)' }))).toBeUndefined();
        expect(habitOf(run({ plan: true, reason: 'no phase applies (last: a failed: in combat at (1,2))' }))).toBe(
            'quiet end',
        );
        expect(habitOf(run({ status: 'done', reason: 'ticks: 100' }))).toBeUndefined();
        expect(habitOf(run({ plan: true, code: 'plan-idle', reason: 'phases make no progress: a' }))).toBe('quiet end');
    });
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

    test('the window takes runs starting in [from, to)', () => {
        const runs = [run(), run({ start: T0 + MIN }), run({ start: T0 + 2 * MIN })];
        expect(tallyWindow(runs, T0 + MIN, T0 + 2 * MIN).runs).toBe(1);
        expect(tallyWindow(runs, T0 + MIN).runs).toBe(2);
        expect(tallyWindow(runs, undefined, T0 + MIN).runs).toBe(1);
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

    test('the CLI compares the window with what came before', () => {
        const cli = join(REPO_ROOT, 'conductor/tools/failure-patterns.ts');
        for (const dir of ['plans', 'tasks']) mkdirSync(join(root, 'conductor', dir), { recursive: true });
        // a plan of the fixture's own: loading the real ones takes a minute
        writeFileSync(
            join(root, 'conductor/plans/calm.ts'),
            `import { definePlan, phase } from '${REPO_ROOT}/conductor/lib/plan';
import wait from '${REPO_ROOT}/conductor/tasks/wait';
export default definePlan({ name: 'calm', phases: [phase(wait, { ticks: 1 }, { name: 'calm-down' })] });
`,
        );
        const since = new Date(T0 + MIN).toISOString();
        const p = Bun.spawnSync(['bun', cli, '--root', root, '--since', since]);
        const out = p.stdout.toString();
        expect(p.exitCode).toBe(0);
        expect(out).toContain('window: 1 runs');
        expect(out).toContain('against: 1 runs');
        expect(out).toContain('settle/flee phases in plans: 1\n');
        expect(out).toContain('plans with supply warnings: 0 (0 warnings)');
        expect(out).not.toContain('could not load');
        expect(Bun.spawnSync(['bun', cli, '--against', since]).exitCode).toBe(2);
        expect(Bun.spawnSync(['bun', cli, '--root', join(root, 'nowhere')]).exitCode).toBe(1);
    }, 60_000);
});
