// stats.ts --methods end to end: the tool run on a fixture checkout (`--root`) holding plan runs of guard-thieve (the
// guard-falador-pickpocket method's plan) and their phase runs' recordings.
import { afterAll, describe, expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { RECORDING_VERSION, recordingFile } from '../../core/drivers/recording';
import { REPO_ROOT } from '../../lib/env';
import type { MethodRuns } from '../../tools/lib/methods';

const BOT = 'tbot';
const METHOD = 'guard-falador-pickpocket';
const root = mkdtempSync(join(tmpdir(), 'stats-methods-'));
const dir = join(root, 'conductor/runs', BOT);
mkdirSync(dir, { recursive: true });
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A run log holding one result event; returns its path. */
function log(name: string, t: number, o: Record<string, unknown>): string {
    const file = join(dir, `${name}.ndjson`);
    const result = { t, type: 'result', bot: BOT, status: 'done', reason: 'r', params: {}, logFile: file, ...o };
    writeFileSync(file, JSON.stringify(result) + '\n');
    return file;
}

/** A recording whose header is version `v` and whose first state starts at Thieving `thieving`. */
function recording(v: number, thieving: number): Buffer {
    const state = {
        skills: [
            { name: 'Thieving', level: thieving, baseLevel: thieving, experience: 0 },
            { name: 'Hitpoints', level: 40, baseLevel: 40, experience: 0 },
        ],
        inventory: [{ name: 'Trout' }],
        equipment: [],
    };
    const lines = [
        { k: 'h', v, at: 1 },
        { k: 'p', d: state },
    ];
    return gzipSync(lines.map(l => JSON.stringify(l) + '\n').join(''));
}

/** A guard-thieve plan run of half an hour at `day`, its one phase run's recording `rec` (none when undefined). */
function planRun(id: string, day: string, rec: Buffer | undefined): void {
    const t = Date.parse(`${day}T01:00:00Z`);
    const phase = log(`${id}-thieving`, t - 1000, { task: 'thieving', runId: `${id}-p`, partOf: id, durationMs: 1000 });
    if (rec) writeFileSync(recordingFile(phase), rec);
    log(`${id}-plan-guard-thieve`, t, {
        task: 'plan:guard-thieve',
        runId: id,
        durationMs: 1_800_000,
        xpGained: { Thieving: 500_000 },
    });
}

planRun('run-0', '2026-09-20', recording(RECORDING_VERSION, 50));
planRun('run-1', '2026-10-02', recording(RECORDING_VERSION, 60));
// A killed run's zero-byte recording, and one from another recording version.
planRun('run-2', '2026-10-03', Buffer.alloc(0));
planRun('run-3', '2026-10-04', recording(RECORDING_VERSION + 1, 70));

function stats(...args: string[]) {
    const p = Bun.spawnSync(['bun', 'conductor/tools/stats.ts', BOT, '--root', root, ...args], {
        cwd: REPO_ROOT,
        stdout: 'pipe',
        stderr: 'pipe',
    });
    return { code: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
}

describe('stats.ts --methods', () => {
    test('--task and --phases are refused', () => {
        for (const extra of [['--task', 'thieving'], ['--phases']]) {
            const r = stats('--methods', ...extra);
            expect(r.code).toBe(2);
            expect(r.stderr).toContain('--methods counts whole plan runs: no --task or --phases');
        }
    }, 30_000);

    test('--json: each method with its runs; start levels from the recordings, unreadable ones skipped with a warning', () => {
        const r = stats('--methods', '--json');
        expect(r.code).toBe(0);
        expect(r.stderr).toMatch(
            /^stats: 2 unreadable recording\(s\) in .*conductor\/runs\/tbot read as missing; first: /m,
        );
        const list = JSON.parse(r.stdout) as MethodRuns[];
        const m = list.find(x => x.method === METHOD)!;
        expect(Object.keys(m).sort()).toEqual(
            [
                'counted',
                'excluded',
                'floor',
                'gap',
                'hours',
                'last',
                'levelRange',
                'method',
                'perRun',
                'plans',
                'runs',
                'toolKind',
                'xpPerHour',
            ].sort(),
        );
        expect(m).toMatchObject({ plans: ['guard-thieve'], runs: 4, hours: 2, excluded: 2, last: '2026-10-04' });
        expect(m.perRun.map(p => [p.runId, p.date, p.levels?.thieving])).toEqual([
            ['run-0', '2026-09-20', 50],
            ['run-1', '2026-10-02', 60],
            ['run-2', '2026-10-03', undefined],
            ['run-3', '2026-10-04', undefined],
        ]);
        expect(m.counted).toEqual({ runs: 2, hours: 1, xpPerHour: { thieving: 1_000_000 } });
        expect(m.floor!.thieving).toBeGreaterThan(0);
        expect(m.perRun[0]!.floor!.thieving).toBeGreaterThan(0);
        // Thieving 50 and 60: no single entry.
        expect(m.entry).toBeUndefined();
        expect(list.filter(x => x.method !== METHOD).every(x => x.runs === 0)).toBe(true);
    }, 30_000);

    test('--since narrows to runs at one level: the entry, its `from` naming the --since', () => {
        const r = stats('--methods', '--since', '2026-10-01');
        expect(r.code).toBe(0);
        const lines = r.stdout.split('\n');
        expect(lines[0]).toBe(`${METHOD} (plans: guard-thieve) · runs 3 · 1.50 h · last 2026-10-04`);
        expect(lines).toContain(
            '  2 runs (1.00 h) with no recorded start left out of the floor and gap below; all runs measured thieving 1,000,000/h',
        );
        expect(r.stdout).toContain('        level: { thieving: 60 },');
        expect(r.stdout).toContain("        from: 'stats.ts tbot --methods --since 2026-10-01',");
        expect(lines.filter(l => l.startsWith('no runs: '))).toHaveLength(1);
    }, 30_000);
});

// A route run (run-task.ts --route) as its logs hold it: no log of its own, a plan log per leg whose result names the
// route (lib/plan-leg.ts), each leg with its phase run; and a plan run of one leg's plan on its own.
describe('stats.ts on a route run', () => {
    const RBOT = 'rbot';
    const rdir = join(root, 'conductor/runs', RBOT);
    mkdirSync(rdir, { recursive: true });
    const t = Date.parse('2026-12-01T01:00:00Z');
    const result = (name: string, at: number, o: Record<string, unknown>) =>
        writeFileSync(
            join(rdir, `${name}.ndjson`),
            JSON.stringify({ t: at, type: 'result', bot: RBOT, status: 'done', reason: 'r', params: {}, ...o }) + '\n',
        );
    const legRun = (plan: string, legName: string, at: number, xp: number) => {
        const tag = { name: 'grind', runId: 'route-1', leg: legName };
        result(`${at}-${plan}-phase`, at - 1, {
            task: 'woodcutting',
            runId: `${at}-p`,
            partOf: `${at}-plan`,
            durationMs: 1000,
        });
        result(`${at}-plan-${plan}`, at, {
            task: `plan:${plan}`,
            runId: `${at}-plan`,
            durationMs: 1_800_000,
            xpGained: { Woodcutting: xp },
            route: tag,
        });
    };
    legRun('chop-a', 'first', t, 10_000);
    legRun('chop-b', 'second', t + 1_800_000, 20_000);
    // the route's RESULT, as run-task.ts logs it into its last leg run's log (lib/runs.ts appendRouteEnd)
    appendFileSync(
        join(rdir, `${t + 1_800_000}-plan-chop-b.ndjson`),
        JSON.stringify({ t: t + 1_800_001, type: 'route-end', status: 'done', kind: 'complete', reason: 'all met' }) +
            '\n',
    );
    result('solo-plan-chop-a', t + 3_600_000, { task: 'plan:chop-a', runId: 'solo', durationMs: 1_800_000 });

    const run = (...args: string[]) => {
        const p = Bun.spawnSync(['bun', 'conductor/tools/stats.ts', RBOT, '--root', root, '--json', ...args], {
            cwd: REPO_ROOT,
            stdout: 'pipe',
            stderr: 'pipe',
        });
        expect(p.exitCode).toBe(0);
        return JSON.parse(p.stdout.toString()) as {
            task: string;
            runs: number;
            hours: number;
            xp: object;
            status: object;
        }[];
    };

    test("counts the route once, with its legs' game time and XP; its legs are not runs of their plans", () => {
        const list = run();
        expect(list.map(v => [v.task, v.runs])).toEqual([
            ['plan:chop-a', 1],
            ['route:grind', 1],
        ]);
        expect(list[1]).toMatchObject({ hours: 1, xp: { Woodcutting: 30_000 }, status: { done: 1 } });
    }, 30_000);

    test('--phases lists each leg as a run of its plan, and the phase runs, beside the route', () => {
        expect(run('--phases').map(v => [v.task, v.runs])).toEqual([
            ['plan:chop-a', 2],
            ['plan:chop-b', 1],
            ['route:grind', 1],
            ['woodcutting', 2],
        ]);
    }, 30_000);
});

describe('stats.ts on runs of two kinds of client', () => {
    test('says so, for a variant and between variants', () => {
        const run = { task: 'chop', durationMs: 60_000, tickMs: 400, xpGained: { Woodcutting: 100 } };
        log('mix-1', 1, { ...run, tickEnd: true, prayersPaired: true });
        log('mix-2', 2, run);
        log('one-3', 3, { ...run, task: 'fish', tickEnd: true });
        log('one-4', 4, { ...run, task: 'fish', tickEnd: true });
        expect(stats('--task', 'chop').stdout).toContain('clients differ (tick-end 1, old 1)');
        expect(stats('--task', 'fish').stdout).not.toContain('differ');
        expect(stats().stdout).toContain("the variants' clients differ");
    }, 30_000);
});
