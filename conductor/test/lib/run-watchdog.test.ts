import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
    check,
    evidenceBlock,
    historyOf,
    type Finding,
    type HistoryEntry,
    IDLE_MS,
    type LogEvent,
    OVERRUN_FLOOR_MS,
    parseNdjson,
} from '../../lib/run-watchdog';

// Trimmed copies of real plan logs and their phase task logs (conductor4, 2026-12-20); see the fixture folder.
const DIR = join(import.meta.dir, '../fixtures/watchdog');
const load = (name: string) => parseNdjson(readFileSync(join(DIR, name), 'utf8'));
const phaseLogs = new Map(readdirSync(DIR).map(f => [f, null as LogEvent[] | null]));
const phaseLog = (path: string) => {
    const name = basename(path);
    if (!phaseLogs.has(name)) return undefined;
    return phaseLogs.get(name) ?? phaseLogs.set(name, load(name)).get(name) ?? undefined;
};

/** The log without its result, as it stood while the run was alive. */
const running = (name: string) => load(name).filter(e => e.type !== 'result');

const WATERFALL = '2026-12-20T03-34-22-087Z-plan-waterfall-quest.ndjson';
const THIEVING40 = '2026-12-20T01-56-35-283Z-plan-thieving-40.ndjson';
const HEALTHY = [
    '2026-12-20T02-39-41-690Z-plan-thieving99.ndjson',
    '2026-12-20T02-31-22-915Z-plan-tools-food-feathers.ndjson',
    '2026-12-20T01-50-02-971Z-plan-melee-chickens.ndjson',
];
// An older plan's run of the same task and phase name ("chicken" took 87 s there): the overrun baseline.
const history: HistoryEntry[] = historyOf('druidic-fed', load('2026-10-24T01-10-53-318Z-plan-druidic-fed.ndjson'));

/** The log as the watchdog sees it at `now`: the plan log up to then and the running phase's task log. */
function at(file: string, now: number, h: HistoryEntry[] = history): Finding[] {
    const events = load(file).filter(e => e.t <= now);
    const last = [...events].toReversed().find(e => e.type === 'phase-start' || e.type === 'phase-end');
    const lf = last?.type === 'phase-start' ? phaseLog(String(last.logFile)) : undefined;
    return check({ events, ...(lf && { phaseEvents: lf }), planFile: file, history: h, now });
}

/** Every moment a check could run: each plan event, and each phase log event of the phase then running. */
function firstFinding(file: string, signal: Finding['signal'], h?: HistoryEntry[]): { t: number; f: Finding } | null {
    const events = load(file);
    const times = new Set(events.map(e => e.t));
    for (const e of events.filter(ev => ev.type === 'phase-start'))
        for (const p of phaseLog(String(e.logFile)) ?? []) times.add(p.t);
    // plus a probe every 30 s over the last phase, for a run killed mid-phase
    const end = events.at(-1)!.t;
    for (let t = events[0]!.t; t <= end; t += 30_000) times.add(t);
    for (const t of [...times].sort((a, b) => a - b)) {
        const f = at(file, t, h).find(x => x.signal === signal);
        if (f) return { t, f };
    }
    return null;
}

const progress = (t: number, gained: string): LogEvent => ({ t, type: 'progress', stepRuns: { mine: 3 }, gained });

const run = (root: string, ...args: string[]) =>
    Bun.spawnSync(['bun', join(import.meta.dir, '../../tools/watchdog.ts'), 'botx', '--root', root, ...args]);
const live = () => {
    const root = mkdtempSync(join(tmpdir(), 'watchdog-'));
    mkdirSync(join(root, 'conductor/runs/botx'), { recursive: true });
    // no pid in the log and written just now: alive
    const lines = readFileSync(join(DIR, WATERFALL), 'utf8')
        .split('\n')
        .filter(l => l && !/"type":"(source|result)"/.test(l));
    writeFileSync(join(root, 'conductor/runs/botx', WATERFALL), lines.join('\n') + '\n');
    return root;
};

describe('the waterfall fish/bank loop', () => {
    test('is a loop at the third cycle, with a plan log that has no progress field', () => {
        const hit = firstFinding(WATERFALL, 'loop')!;
        expect(hit.f.detail).toMatchObject({ cycle: ['bank-start', 'fish'], repeats: 3 });
        const ends = load(WATERFALL).filter(e => e.type === 'phase-end' && e.t <= hit.t);
        // 3 cycles of 2 phases: the 6th phase run ended (the old runs had 9 cycles)
        expect(ends).toHaveLength(6);
        expect(hit.f.evidence).toContain("questDone('waterfall')");
        expect(hit.f.evidence).toContain('Fishing +');
    });

    test('shows the finding line the tool prints', () => {
        const hit = firstFinding(WATERFALL, 'loop')!;
        expect(`WATCHDOG conductor4 ${hit.f.signal} ${hit.f.plan} ${hit.f.evidence}`).toMatch(
            /^WATCHDOG conductor4 loop waterfall-quest bank-start > fish repeated 3 times in \d+m with progress unchanged/,
        );
    });

    test('is not a loop before the third cycle', () => {
        const ends = load(WATERFALL).filter(e => e.type === 'phase-end');
        expect(at(WATERFALL, ends[4]!.t).filter(f => f.signal === 'loop')).toEqual([]);
    });

    test('a declared progress that moves between cycles is no loop', () => {
        const events = running(WATERFALL).map(e => (e.type === 'select' ? { ...e, progress: `stage-${e.t}` } : e));
        expect(check({ events, now: events.at(-1)!.t }).filter(f => f.signal === 'loop')).toEqual([]);
    });

    test('a declared progress that stays put is a loop', () => {
        const events = running(WATERFALL).map(e => (e.type === 'select' ? { ...e, progress: 'none|rope' } : e));
        const f = check({ events, now: events.at(-1)!.t }).find(x => x.signal === 'loop');
        expect(f?.evidence).toContain('none|rope');
    });

    test('stalls once the progress has not moved for 30 minutes', () => {
        const events = load(WATERFALL);
        const t0 = events[0]!.t;
        expect(check({ events, now: t0 + 29 * 60_000 }).some(f => f.signal === 'stall')).toBe(false);
        const stall = check({ events, now: t0 + 31 * 60_000 }).find(f => f.signal === 'stall');
        expect(stall?.evidence).toMatch(/^no progress for 31m \(last: plan start/);
    });
});

describe('the thieving-40 chicken phase that never looted', () => {
    test('overruns the 87 s it took in an earlier plan, once past 4x that', () => {
        const hit = firstFinding(THIEVING40, 'overrun')!;
        const phaseStart = load(THIEVING40).find(e => e.type === 'phase-start')!.t;
        expect(hit.f.evidence).toMatch(
            /^chicken \(combat\) running 6m, over 4x its longest earlier run \(87s, 1 runs\)/,
        );
        expect(hit.t - phaseStart).toBeGreaterThan(4 * 87_000);
        expect(hit.t - phaseStart).toBeLessThan(6.5 * 60_000);
    });

    test('says nothing without a baseline: no earlier run of that phase to compare with', () => {
        expect(firstFinding(THIEVING40, 'overrun', [])).toBeNull();
    });

    test('is not idle: it gained XP the whole time', () => {
        expect(firstFinding(THIEVING40, 'idle')).toBeNull();
    });

    test('the log ends in an error result, so the watchdog has nothing to say about a finished run', () => {
        expect(at(THIEVING40, load(THIEVING40).at(-1)!.t)).toEqual([]);
    });
});

describe.each(HEALTHY)('healthy: %s', file => {
    test('no finding at any moment, with the old runs as the baseline', () => {
        expect(firstFinding(file, 'loop')).toBeNull();
        expect(firstFinding(file, 'stall')).toBeNull();
        expect(firstFinding(file, 'idle')).toBeNull();
        expect(firstFinding(file, 'overrun')).toBeNull();
    });

    test('and none with no baseline', () => {
        for (const signal of ['loop', 'stall', 'idle', 'overrun'] as const)
            expect(firstFinding(file, signal, [])).toBeNull();
    });
});

describe('idle', () => {
    const plan: LogEvent[] = [
        {
            t: 0,
            type: 'start',
            plan: 'p',
            phases: [
                { phase: 'a', task: 'mining' },
                { phase: 'w', task: 'wait' },
            ],
            stops: [],
        },
        { t: 1, type: 'select', phase: 'a', planReads: { "level('Mining')": 5 } },
        { t: 2, type: 'phase-start', phase: 'a', index: 0, runId: 'r1', logFile: 'a.ndjson' },
    ];
    test('flags the same steps and XP for 6 minutes', () => {
        const log = [
            progress(30_000, 'Mining +100'),
            ...[1, 2, 3, 4, 5, 6, 7].map(m => progress(30_000 + m * 60_000, 'Mining +200')),
        ];
        const none = check({ events: plan, phaseEvents: log, now: 30_000 + 6 * 60_000 });
        expect(none.filter(f => f.signal === 'idle')).toEqual([]);
        const f = check({ events: plan, phaseEvents: log, now: 30_000 + 7 * 60_000 }).find(x => x.signal === 'idle');
        expect(f?.evidence).toMatch(/^a \(mining\) shows the same steps and XP for 6m: Mining \+200/);
    });

    test('flags a task log that went silent', () => {
        const f = check({ events: plan, phaseEvents: [progress(30_000, 'Mining +100')], now: 30_000 + IDLE_MS + 1 });
        expect(f.find(x => x.signal === 'idle')?.evidence).toContain('wrote nothing to its log for 6m');
    });

    test('a wait phase may sit unchanged', () => {
        const events = [...plan.slice(0, 2), { ...plan[2]!, phase: 'w' }];
        const log = [progress(30_000, ''), progress(60_000, '')];
        expect(check({ events, phaseEvents: log, now: (30 * 60_000) / 2 }).filter(f => f.signal === 'idle')).toEqual(
            [],
        );
    });
});

describe('overrun', () => {
    test('needs the floor as well as the factor', () => {
        const events: LogEvent[] = [
            { t: 0, type: 'start', plan: 'p', phases: [{ phase: 'a', task: 'mining' }], stops: [] },
            { t: 1, type: 'select', phase: 'a', progress: 1 },
            { t: 2, type: 'phase-start', phase: 'a', index: 0, runId: 'r1', logFile: 'a.ndjson' },
        ];
        const h: HistoryEntry[] = [{ file: 'x', key: 'mining/a', ms: 10_000 }];
        const phaseEvents: LogEvent[] = [{ t: 3, type: 'progress', stepRuns: {}, gained: 'Mining +1' }];
        expect(check({ events, phaseEvents, history: h, now: 2 + 5 * 60_000 }).some(f => f.signal === 'overrun')).toBe(
            false,
        );
        expect(
            check({ events, phaseEvents, history: h, now: 2 + OVERRUN_FLOOR_MS + 1 }).some(f => f.signal === 'overrun'),
        ).toBe(true);
    });

    test("the plan log's own history entries are left out, its earlier runs in the log are used", () => {
        const events: LogEvent[] = [
            { t: 0, type: 'start', plan: 'p', phases: [{ phase: 'a', task: 'mining' }], stops: [] },
            { t: 2, type: 'phase-start', phase: 'a', index: 0, runId: 'r1', logFile: 'a' },
            { t: 3, type: 'phase-end', phase: 'a', runId: 'r1', status: 'done', durationMs: 60_000, xpGained: {} },
            { t: 4, type: 'phase-start', phase: 'a', index: 1, runId: 'r2', logFile: 'a' },
        ];
        const own: HistoryEntry[] = [{ file: 'me', key: 'mining/a', ms: 3_600_000 }];
        const f = check({ events, history: own, planFile: 'me', now: 4 + 6 * 60_000 }).find(
            x => x.signal === 'overrun',
        );
        expect(f?.evidence).toContain('longest earlier run (60s, 1 runs)');
    });
});

test('a finished or empty log has no findings', () => {
    expect(check({ events: [], now: 1 })).toEqual([]);
});

describe('the evidence block', () => {
    test('names the logs, the last phase runs and each progress signature once', () => {
        const events = running(WATERFALL);
        const lines = evidenceBlock(events, { plan: 'P.ndjson', phase: 'F.ndjson' });
        expect(lines[0]).toContain('P.ndjson');
        expect(lines[1]).toContain('F.ndjson');
        expect(lines.filter(l => /^ {4}\d\d:\d\d (fish|bank-start) done/.test(l))).toHaveLength(6);
        expect(lines.filter(l => l.includes("questDone('waterfall')"))).toHaveLength(1);
    });
});

describe('the command', () => {
    test('--exit-on-finding prints the WATCHDOG lines and the evidence, and exits 2', () => {
        const root = live();
        const r = run(root, '--watch', '--exit-on-finding', '--interval', '1');
        expect(r.exitCode).toBe(2);
        const out = r.stdout.toString();
        expect(out).toMatch(/^WATCHDOG botx loop waterfall-quest /m);
        expect(out).toContain('plan log:');
        expect(
            out
                .split('\n')
                .filter(l => l.startsWith('WATCHDOG '))
                .every(l => /^WATCHDOG \S+ (loop|stall|idle|overrun) \S+ .+$/.test(l)),
        ).toBe(true);
    });

    test('--ignore drops a signal, and with none left --exit-on-finding exits 0 once no run is live', () => {
        const root = live();
        const r = run(root, '--ignore', 'loop', '--ignore', 'stall', '--ignore', 'idle', '--ignore', 'overrun');
        expect(r.exitCode).toBe(0);
        expect(r.stdout.toString()).toBe('');
        expect(run(root, '--ignore', 'bogus').exitCode).toBe(2);
    });

    test('--since-last does not report what an earlier watcher reported', () => {
        const root = live();
        expect(run(root, '--since-last').stdout.toString()).toContain('WATCHDOG botx loop');
        expect(run(root, '--since-last').stdout.toString()).toBe('');
        expect(run(root).stdout.toString()).toContain('WATCHDOG botx loop');
    });

    test('--exit-on-finding without --watch is a usage error', () => {
        expect(run(live(), '--exit-on-finding').exitCode).toBe(2);
    });
});
