import { FAST_STALL_MS, IDLE_MS, OVERRUN_FLOOR_MS, OVERRUN_MIN_RUNS, STALL_MS } from '../../lib/run-signals';
import { lastPhaseEvent, type LogEvent, parseEvents } from '../../lib/run-logs';
import {
    CRASH_REPORT_MS,
    crashFinding,
    evidenceBlock,
    isRunTaskOf,
    LIVE_LOG_MS,
    mayExitClean,
    NO_RUN_GRACE_MS,
    runStatus,
} from '../../lib/run-status';
import { describe, expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { check, historyOf, type Finding, type HistoryEntry } from '../../lib/run-watchdog';
import { digest } from '../../lib/run-efficiency';
import { claimSeen, parseSeen, pruneSeen, REPORT_AGAIN_MS } from '../../tools/lib/watchdog-seen';

// Trimmed copies of real plan logs and their phase task logs (conductor4, 2026-12-20); see the fixture folder.
const DIR = join(import.meta.dir, '../fixtures/watchdog');
const load = (name: string) => parseEvents(readFileSync(join(DIR, name), 'utf8'));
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

    test('what the until read as text stays out of the lines: it can hold a name', () => {
        const last = { phase: 'fish', reason: 'Bob stole it' };
        const said = (moves: boolean) => {
            const events = running(WATERFALL).map((e, i) =>
                e.type === 'select'
                    ? { ...e, planReads: { last, "chat('x')": 'Bob: hi', "inv('Rope')": moves && i < 40 ? i : 1 } }
                    : e,
            );
            const last10h = events.at(-1)!.t + 36_000_000;
            return [events.at(-1)!.t, last10h].flatMap(now => check({ events, now })).map(f => f.evidence);
        };
        const lines = [...said(false), ...said(true)];
        expect(lines.join('\n')).toContain("inv('Rope')");
        expect(lines.join('\n')).not.toContain('Bob');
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
    test('says nothing by the one 87 s run of an earlier plan: one run is no norm', () => {
        expect(firstFinding(THIEVING40, 'overrun')).toBeNull();
    });

    test(`overruns an 87 s phase once it has ${OVERRUN_MIN_RUNS} earlier runs, past 4x that`, () => {
        const three = [history, history, history].flat();
        const hit = firstFinding(THIEVING40, 'overrun', three)!;
        const phaseStart = load(THIEVING40).find(e => e.type === 'phase-start')!.t;
        expect(hit.f.evidence).toMatch(
            /^chicken \(combat\) running 6m, over 4x its longest earlier run \(87s, 3 runs\)/,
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

    test('stalls fast with no baseline: Attack XP only, the goal (Thieving) unmoved, past 8 minutes', () => {
        const hit = firstFinding(THIEVING40, 'stall', [])!;
        const phaseStart = load(THIEVING40).find(e => e.type === 'phase-start')!.t;
        expect(hit.f.evidence).toMatch(
            /^chicken running \d+m, gained XP only in other skills \(Attack \+\d+.*\) and goal progress unmoved/,
        );
        expect(hit.t - phaseStart).toBeGreaterThan(FAST_STALL_MS);
        expect(hit.t - phaseStart).toBeLessThan(FAST_STALL_MS + 2 * 60_000);
    });

    test('the log ends in an error result, so the watchdog has nothing to say about a finished run', () => {
        expect(at(THIEVING40, load(THIEVING40).at(-1)!.t)).toEqual([]);
    });
});

// A drop hunt: `until: law(v) > 0`, no declared progress, no goal skill. It took 12 minutes of ice warriors, Strength
// XP the whole way, and the watchdog called it a stall at 4 (20 Dec 2026).
const LAW_RUNE = '2026-12-20T20-54-57-456Z-plan-qs2-law-rune.ndjson';

describe('a goal that is one event (qs2-law-rune hunting a Law rune drop)', () => {
    test('no fast stall: nothing between start and done to see it move by', () => {
        expect(firstFinding(LAW_RUNE, 'stall', [])).toBeNull();
    });

    test('the plain stall still applies once STALL_MS passes', () => {
        const events = running(LAW_RUNE);
        const hunt = events.findLast(e => e.type === 'phase-start')!;
        const hold = events.filter(e => e.t <= hunt.t);
        const stall = check({ events: hold, phaseEvents: [], now: events[0]!.t + STALL_MS + 60_000 }).find(
            f => f.signal === 'stall',
        );
        expect(stall?.evidence).toMatch(/^no progress for/);
    });

    test('a declared progress makes the goal measured again: the fast stall is back', () => {
        const events: LogEvent[] = [
            { t: 0, type: 'start', plan: 'p', phases: [{ phase: 'hunt', task: 'combat' }], stops: [] },
            { t: 1, type: 'select', phase: 'hunt', progress: 'kills:0' },
            { t: 2, type: 'phase-start', phase: 'hunt', index: 0, runId: 'r1', logFile: 'h.ndjson' },
        ];
        const phaseEvents = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(m => ({
            t: 2 + m * 60_000,
            type: 'progress',
            stepRuns: { fight: m },
            gained: `Strength +${m * 1000}`,
        }));
        const now = 2 + FAST_STALL_MS + 60_000;
        expect(check({ events, phaseEvents, now }).find(f => f.signal === 'stall')?.detail.fast).toBe(true);
        const oneEvent = events.map(e =>
            e.type === 'select' ? { ...e, progress: undefined, planReads: { "inv('Law rune')": 0 } } : e,
        );
        expect(check({ events: oneEvent, phaseEvents, now }).some(f => f.signal === 'stall')).toBe(false);
    });
});

describe.each(HEALTHY)('healthy: %s', file => {
    test('no finding at any moment, with the old runs as the baseline', () => {
        expect(firstFinding(file, 'loop')).toBeNull();
        expect(firstFinding(file, 'stall')).toBeNull();
        expect(firstFinding(file, 'idle')).toBeNull();
        expect(firstFinding(file, 'overrun')).toBeNull();
        expect(firstFinding(file, 'short-trip')).toBeNull();
    });

    test('and none with no baseline', () => {
        for (const signal of ['loop', 'stall', 'idle', 'overrun', 'short-trip'] as const)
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

describe('a host sleep (a `sleep` event from lib/awake-clock.ts)', () => {
    const H = 3_600_000;
    const plan: LogEvent[] = [
        { t: 0, type: 'start', plan: 'p', phases: [{ phase: 'a', task: 'mining' }], stops: [] },
        { t: 1, type: 'select', phase: 'a', planReads: { "level('Mining')": 5 } },
        { t: 2, type: 'phase-start', phase: 'a', index: 0, runId: 'r1', logFile: 'a.ndjson' },
    ];
    const log = [progress(30_000, 'Mining +100'), progress(60_000, 'Mining +200')];
    const sleep: LogEvent = { t: 60_000 + 5 * H, type: 'sleep', from: 60_000, to: 60_000 + 5 * H, ms: 5 * H - 5_000 };
    const now = 60_000 + 5 * H + 60_000;

    test('without the event, five hours asleep read as a stalled, silent run', () => {
        const signals = check({ events: plan, phaseEvents: log, now }).map(f => f.signal);
        expect(signals).toContain('stall');
        expect(signals).toContain('idle');
    });

    test('with it, in the plan log or the phase log or both, the sleep counts for nothing', () => {
        expect(check({ events: [...plan, sleep], phaseEvents: log, now })).toEqual([]);
        expect(check({ events: plan, phaseEvents: [...log, sleep], now })).toEqual([]);
        expect(check({ events: [...plan, sleep], phaseEvents: [...log, sleep], now })).toEqual([]);
    });

    test('time awake after the wake still counts', () => {
        const late = now + IDLE_MS;
        expect(check({ events: [...plan, sleep], phaseEvents: log, now: late }).map(f => f.signal)).toEqual(['idle']);
    });
});

describe('overrun', () => {
    test('needs the floor as well as the factor', () => {
        const events: LogEvent[] = [
            { t: 0, type: 'start', plan: 'p', phases: [{ phase: 'a', task: 'mining' }], stops: [] },
            { t: 1, type: 'select', phase: 'a', progress: 1 },
            { t: 2, type: 'phase-start', phase: 'a', index: 0, runId: 'r1', logFile: 'a.ndjson' },
        ];
        const h: HistoryEntry[] = [10_000, 8_000, 9_000].map(ms => ({ file: 'x', key: 'mining/a', ms }));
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
            ...[1, 2, 3].flatMap((i): LogEvent[] => [
                { t: 2 * i, type: 'phase-start', phase: 'a', index: i - 1, runId: `r${i}`, logFile: 'a' },
                {
                    t: 2 * i + 1,
                    type: 'phase-end',
                    phase: 'a',
                    runId: `r${i}`,
                    status: 'done',
                    durationMs: 60_000,
                    xpGained: {},
                },
            ]),
            { t: 8, type: 'phase-start', phase: 'a', index: 3, runId: 'r4', logFile: 'a' },
        ];
        const own: HistoryEntry[] = [{ file: 'me', key: 'mining/a', ms: 3_600_000 }];
        const f = check({ events, history: own, planFile: 'me', now: 8 + 6 * 60_000 }).find(
            x => x.signal === 'overrun',
        );
        expect(f?.evidence).toContain('longest earlier run (60s, 3 runs)');
    });

    test(`says nothing with fewer than ${OVERRUN_MIN_RUNS} earlier runs, however long it runs`, () => {
        const events: LogEvent[] = [
            { t: 0, type: 'start', plan: 'p', phases: [{ phase: 'a', task: 'mining' }], stops: [] },
            { t: 1, type: 'select', phase: 'a', progress: 1 },
            { t: 2, type: 'phase-start', phase: 'a', index: 0, runId: 'r1', logFile: 'a.ndjson' },
        ];
        const h: HistoryEntry[] = [10_000, 8_000].map(ms => ({ file: 'x', key: 'mining/a', ms }));
        expect(check({ events, history: h, now: 2 + 60 * 60_000 }).some(f => f.signal === 'overrun')).toBe(false);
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
                .every(l =>
                    /^WATCHDOG \S+ (loop|stall|idle|overrun|short-trip|unmeasured|detour|visible-not-taken|danger) \S+ .+$/.test(
                        l,
                    ),
                ),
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

    test('a plan whose process died without a result is a crash: an idle line and exit 2', () => {
        const root = live();
        const file = join(root, 'conductor/runs/botx', WATERFALL);
        // a pid no process has
        const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
        lines.splice(1, 0, JSON.stringify({ t: 1, type: 'source', pid: 2 ** 22 + 1 }));
        writeFileSync(file, lines.join('\n') + '\n');
        // a log already dead when the watcher starts (a deliberate stop) is no run and no crash
        const before = run(root);
        expect(before.exitCode).toBe(0);
        expect(before.stdout.toString()).toBe('');
        // one written after the watcher started died under it
        const later = new Date(Date.now() + 60_000);
        utimesSync(file, later, later);
        const r = run(root, '--watch', '--exit-on-finding', '--ignore', 'idle');
        expect(r.exitCode).toBe(2);
        expect(r.stdout.toString()).toMatch(/^WATCHDOG botx idle waterfall-quest process \d+ died without a result/m);
    });

    test('only the newest plan log counts: an older live one is not the bot run', () => {
        const root = live();
        writeFileSync(
            join(root, 'conductor/runs/botx', '9999-plan-later.ndjson'),
            '{"t":1,"type":"start","plan":"x"}\n{"t":2,"type":"result"}\n',
        );
        expect(run(root).stdout.toString()).toBe('');
    });

    test('--json with --exit-on-finding or --since-last is refused', () => {
        expect(run(live(), '--json', '--since-last').exitCode).toBe(2);
        expect(run(live(), '--json', '--watch', '--exit-on-finding').exitCode).toBe(2);
    });

    test('--exit-on-finding without --watch is a usage error', () => {
        expect(run(live(), '--exit-on-finding').exitCode).toBe(2);
    });
});

const routeTag = (leg: string) => ({ name: 'r', runId: 'route-1', leg });
/** A process isRunTaskOf reads as `run-task.ts botx`: the route process the legs' logs name by pid. */
const routeProcess = () =>
    // no stdio: its sleep outlives a kill of the shell, and must not hold the test runner's output open
    Bun.spawn(['bash', '-c', 'sleep 60; :', 'run-task.ts', 'botx'], { stdio: ['ignore', 'ignore', 'ignore'] });

/** The live waterfall run (live()) as leg `leg` of process `pid`. */
const liveLeg = (root: string, pid: number, leg: string): string => {
    const lines = readFileSync(join(root, 'conductor/runs/botx', WATERFALL), 'utf8')
        .split('\n')
        .filter(Boolean);
    lines.unshift(JSON.stringify({ t: 1, type: 'source', pid, route: routeTag(leg) }));
    return lines.join('\n') + '\n';
};

describe('a route (run-task.ts --route): its legs are plan logs', () => {
    const ALL = ['loop', 'stall', 'idle', 'overrun', 'short-trip'].flatMap(s => ['--ignore', s]);
    test("a leg's DIGEST names the leg", () => {
        const root = live();
        const proc = routeProcess();
        try {
            writeFileSync(join(root, 'conductor/runs/botx', WATERFALL), liveLeg(root, proc.pid, 'second'));
            const r = run(root, '--watch', '--exit-on-finding', '--interval', '1', '--digest-every', '0.02', ...ALL);
            expect(r.exitCode).toBe(3);
            expect(r.stdout.toString()).toMatch(/^DIGEST botx leg second$/m);
        } finally {
            proc.kill();
        }
    });

    test('a route between legs for over 10 minutes is a finding: an idle line naming the leg, and exit 2', () => {
        const root = live();
        const proc = routeProcess();
        try {
            // the leg's result 11 minutes ago, its process still running and no next leg log
            const resultAt = Date.now() - 11 * 60_000;
            const leg = [
                { t: resultAt - 1000, type: 'source', pid: proc.pid, route: routeTag('first') },
                { t: resultAt - 500, type: 'start', plan: 'chop' },
                { t: resultAt, type: 'result', status: 'done', route: routeTag('first') },
            ];
            writeFileSync(
                join(root, 'conductor/runs/botx', WATERFALL),
                leg.map(e => JSON.stringify(e)).join('\n') + '\n',
            );
            const r = run(root, '--watch', '--exit-on-finding', '--interval', '1');
            expect(r.exitCode).toBe(2);
            expect(r.stdout.toString()).toMatch(
                new RegExp(
                    `^WATCHDOG botx idle chop route between legs for 66\\ds after leg first's result \\(process ${proc.pid} still runs\\)$`,
                    'm',
                ),
            );
        } finally {
            proc.kill();
        }
    });

    test('--watch waits out a route between legs, then follows the next leg as it opens', async () => {
        const root = live();
        const dir = join(root, 'conductor/runs/botx');
        const proc = routeProcess();
        const leg1 = join(dir, WATERFALL);
        // the legs are the waterfall run, every signal ignored: only the run's state can end the watch
        const second = liveLeg(root, proc.pid, 'second');
        writeFileSync(leg1, liveLeg(root, proc.pid, 'first'));
        const watcher = Bun.spawn(
            ['bun', join(import.meta.dir, '../../tools/watchdog.ts'), 'botx', '--root', root, '--watch'].concat([
                '--exit-on-finding',
                '--interval',
                '1',
                ...ALL,
            ]),
            { stdout: 'pipe' },
        );
        try {
            await Bun.sleep(3000);
            expect(watcher.exitCode).toBeNull();
            // the first leg ends; a plan run's end would exit 0 here ("no live plan run left")
            appendFileSync(
                leg1,
                JSON.stringify({ t: 9, type: 'result', status: 'done', route: routeTag('first') }) + '\n',
            );
            await Bun.sleep(3000);
            expect(watcher.exitCode).toBeNull();
            // the second leg opens (its stamp sorts after the first's) and its process dies under it: a crash of it
            writeFileSync(join(dir, '9999-plan-waterfall-quest.ndjson'), second);
            proc.kill();
            expect(await watcher.exited).toBe(2);
            const out = await new Response(watcher.stdout).text();
            expect(out).toMatch(/^WATCHDOG botx idle waterfall-quest process \d+ died without a result/m);
            expect(out).toContain('9999-plan-waterfall-quest.ndjson');
        } finally {
            watcher.kill();
            proc.kill();
        }
    }, 30_000);
});

const ev = (...types: string[]): LogEvent[] => types.map((type, t) => ({ t, type }));
const file = () => join(mkdtempSync(join(tmpdir(), 'seen-')), '.watchdog-seen.json');

describe('run status', () => {
    test('a result means finished, whatever the process', () => {
        expect(runStatus(ev('start', 'result'), 5, true, 0, true)).toBe('finished');
        expect(runStatus(ev('start', 'result'), 5, false, 0, true)).toBe('finished');
    });
    test('a log with a pid is live while the process is, crashed when it died lately, stale when long ago', () => {
        expect(runStatus(ev('start'), 5, true, 99 * 3_600_000, false)).toBe('live');
        expect(runStatus(ev('start'), 5, false, 60_000, true)).toBe('crashed');
        expect(runStatus(ev('start'), 5, false, CRASH_REPORT_MS + 1, true)).toBe('stale');
    });
    test('a dead pid whose death this watcher did not see is no crash: a deliberate stop leaves the same log', () => {
        expect(runStatus(ev('start'), 5, false, 60_000, false)).toBe('stale');
        expect(runStatus(ev('start'), 5, false, 60_000, true)).toBe('crashed');
    });
    test('a log with no pid is live while written to lately', () => {
        expect(runStatus(ev('start'), undefined, false, LIVE_LOG_MS - 1, false)).toBe('live');
        expect(runStatus(ev('start'), undefined, false, LIVE_LOG_MS, false)).toBe('stale');
    });
    test('only a run-task.ts command line naming the bot is its process', () => {
        expect(isRunTaskOf('bun\0conductor/run-task.ts\0botx\0--plan\0p', 'botx')).toBe(true);
        expect(isRunTaskOf('bun\0conductor/run-task.ts\0boty', 'botx')).toBe(false);
        expect(isRunTaskOf('vim\0botx', 'botx')).toBe(false);
    });
    test('the crash finding is a line the format accepts', () => {
        const events: LogEvent[] = [
            { t: 0, type: 'start', plan: 'p' },
            { t: 1000, type: 'select' },
        ];
        const f = crashFinding(events, 42);
        expect(`WATCHDOG botx ${f.signal} ${f.plan} ${f.evidence}`).toMatch(
            /^WATCHDOG \S+ (loop|stall|idle|overrun|short-trip|unmeasured|detour|visible-not-taken|danger) \S+ .+$/,
        );
        expect(f.evidence).toBe('process 42 died without a result (last event 1970-01-01T00:00:01.000Z)');
    });
    test('lastPhaseEvent is the latest start or end', () => {
        expect(
            lastPhaseEvent([
                { t: 1, type: 'phase-start' },
                { t: 2, type: 'select' },
            ])?.t,
        ).toBe(1);
        expect(lastPhaseEvent([])).toBeUndefined();
    });
});

describe('the exit decision', () => {
    const base = { bots: ['a', 'b'], startedAt: 0, now: 1 };
    test('never while a run is live', () => {
        expect(mayExitClean({ ...base, live: new Set(['a']), seenLive: new Set(['a', 'b']), now: 1e9 })).toBe(false);
    });
    test('not when one bot ended and the other has not started, until the grace passed', () => {
        const a = { ...base, live: new Set<string>(), seenLive: new Set(['a']) };
        expect(mayExitClean(a)).toBe(false);
        expect(mayExitClean({ ...a, now: NO_RUN_GRACE_MS + 1 })).toBe(true);
    });
    test('when every bot was seen and ended', () => {
        expect(mayExitClean({ ...base, live: new Set(), seenLive: new Set(['a', 'b']) })).toBe(true);
    });
    test('when none ever started, after the grace', () => {
        expect(mayExitClean({ ...base, live: new Set(), seenLive: new Set() })).toBe(false);
        expect(mayExitClean({ ...base, live: new Set(), seenLive: new Set(), now: NO_RUN_GRACE_MS + 1 })).toBe(true);
    });
});

describe('the seen-file', () => {
    test('parses a torn or foreign file as empty and keeps only numbers', () => {
        expect(parseSeen('{"a":1')).toEqual({});
        expect(parseSeen('[1]')).toEqual({});
        expect(parseSeen('{"a":1,"b":"x"}')).toEqual({ a: 1 });
    });
    test('prunes entries older than the report-again time', () => {
        expect(pruneSeen({ old: 0, new: REPORT_AGAIN_MS }, REPORT_AGAIN_MS + 1)).toEqual({ new: REPORT_AGAIN_MS });
    });
    test('a claim suppresses a second one until the time passed, and leaves no temp file', () => {
        const f = file();
        expect(claimSeen(f, ['x', 'y'], 1000)).toEqual(['x', 'y']);
        expect(claimSeen(f, ['x', 'z'], 2000)).toEqual(['z']);
        expect(claimSeen(f, ['x'], 1000 + REPORT_AGAIN_MS)).toEqual(['x']);
        expect(readdirSync(join(f, '..'))).toEqual(['.watchdog-seen.json']);
    });
    test('a claim keeps what another watcher wrote, drops what is old, and survives a torn file', () => {
        const f = file();
        writeFileSync(f, JSON.stringify({ other: 5000, ancient: 0 }));
        claimSeen(f, ['mine'], 5000 + REPORT_AGAIN_MS - 1);
        expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ other: 5000, mine: 5000 + REPORT_AGAIN_MS - 1 });
        writeFileSync(f, '{"torn":');
        expect(claimSeen(f, ['x'], 1)).toEqual(['x']);
        expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ x: 1 });
    });
    test('a missing directory still reports', () => {
        expect(claimSeen('/nonexistent-dir-x/.seen', ['x'], 1)).toEqual(['x']);
    });
});

// A mine/hand-over loop whose pack was full of quest junk: 3 essence a trip (conductor4, 2026-12-20).
const PRIEST = '2026-12-20T05-52-52-364Z-plan-priest-in-peril.ndjson';
// Full-pack loops that are right: 25 iron ores a trip to the bank, 14-27 swordfish a trip.
const FULL_PACKS = [
    '2026-10-16T05-33-53-584Z-plan-iron-bulk.ndjson',
    '2026-10-23T07-41-26-016Z-plan-catherby-swordfish.ndjson',
];

const ended = (t: number, phase: string, haul: number, durationMs: number): LogEvent[] => [
    { t: t - durationMs, type: 'phase-start', phase, runId: `r${t}` },
    {
        t,
        type: 'phase-end',
        phase,
        runId: `r${t}`,
        status: 'done',
        durationMs,
        reason: `stop-full: inventory full: ${haul} logs`,
    },
];
const base: LogEvent[] = [{ t: 0, type: 'start', plan: 'p', phases: [] }];

describe('short-trip', () => {
    test('the priest-in-peril essence loop is flagged on its second small haul', () => {
        const hit = firstFinding(PRIEST, 'short-trip')!;
        expect(hit).not.toBeNull();
        const mineEnds = load(PRIEST).filter(e => e.type === 'phase-end' && e.phase === 'mine');
        expect(hit.t).toBe(mineEnds[1]!.t);
        expect(hit.f.detail).toMatchObject({ phase: 'mine', hauls: [3, 3], what: 'ores' });
        const line = `WATCHDOG conductor4 ${hit.f.signal} ${hit.f.plan} ${hit.f.evidence}`;
        expect(line).toMatch(
            /^WATCHDOG conductor4 short-trip priest-in-peril mine filled the pack 2 times running with only 3 and 3 ores/,
        );
        expect(line).toMatch(
            /^WATCHDOG \S+ (loop|stall|idle|overrun|short-trip|unmeasured|detour|visible-not-taken|danger) \S+ .+$/,
        );
        console.log(line);
    });

    test('one small haul is not enough', () => {
        const first = load(PRIEST).filter(e => e.type === 'phase-end' && e.phase === 'mine')[0]!;
        expect(at(PRIEST, first.t).filter(f => f.signal === 'short-trip')).toEqual([]);
    });

    test.each(FULL_PACKS)('full hauls are not flagged: %s', name => {
        expect(firstFinding(name, 'short-trip')).toBeNull();
    });

    test('a short gather-then-use cycle at the spot (small overhead) is a choice, not starvation', () => {
        // 8 logs each, 25 s chopping and 30 s burning between: overhead barely above the gather
        const events = [...base, ...ended(60_000, 'chop', 8, 25_000), ...ended(120_000, 'chop', 8, 25_000)];
        expect(check({ events, now: 130_000 }).filter(f => f.signal === 'short-trip')).toEqual([]);
    });

    test('the same hauls with a long trip between are short trips', () => {
        const events = [...base, ...ended(60_000, 'chop', 8, 25_000), ...ended(180_000, 'chop', 8, 25_000)];
        expect(check({ events, now: 190_000 }).filter(f => f.signal === 'short-trip')).toHaveLength(1);
    });

    test('a big haul in between resets it', () => {
        const events = [
            ...base,
            ...ended(60_000, 'chop', 3, 5_000),
            ...ended(180_000, 'chop', 24, 25_000),
            ...ended(300_000, 'chop', 3, 5_000),
        ];
        expect(check({ events, now: 310_000 }).filter(f => f.signal === 'short-trip')).toEqual([]);
    });

    test('a run that did not fill the pack in between resets it', () => {
        const mid = ended(180_000, 'chop', 3, 5_000).map(e =>
            e.type === 'phase-end' ? { ...e, status: 'done', reason: 'finish: out of time' } : e,
        );
        const events = [...base, ...ended(60_000, 'chop', 3, 5_000), ...mid, ...ended(300_000, 'chop', 3, 5_000)];
        expect(check({ events, now: 310_000 }).filter(f => f.signal === 'short-trip')).toEqual([]);
    });
});

describe('the digest', () => {
    test('is short and has the runs, the pack, the time split and the XP rate', () => {
        const events = load(PRIEST).filter(e => e.t <= load(PRIEST).filter(x => x.type === 'phase-end')[40]!.t);
        const now = events.at(-1)!.t;
        const lines = digest(events, now, 10 * 60_000, 400);
        console.log(lines.join('\n'));
        expect(lines.length).toBeLessThanOrEqual(16);
        expect(lines.filter(l => /^ {4}\d\d:\d\d /.test(l))).toHaveLength(8);
        expect(lines.join('\n')).toMatch(/pack at \d\d:\d\d: \d+ free: /);
        expect(lines.join('\n')).toMatch(/time: .*travel \d+%/);
        expect(lines.join('\n')).toMatch(/xp per game-hour: .*Mining \d+\/h/);
        expect(lines.join('\n')).toContain('haul 3 ores');
    });

    test('scales the window by the log tick length', () => {
        const events = load(PRIEST).filter(e => e.type !== 'result');
        const now = events.at(-1)!.t;
        expect(digest(events, now, 600_000, 200)[0]).toContain('last 20 game-min');
        expect(digest(events, now, 600_000, 400)[0]).toContain('last 10 game-min');
        // not measured: wall minutes, and no rate
        const unknown = digest(events, now, 600_000, undefined);
        expect(unknown[0]).toContain('last 10 wall-min');
        expect(unknown.join('\n')).toContain('xp per game-hour: unknown (tick length not measured)');
    });

    test('--digest-every prints it and exits 3 once the window has passed with no finding', () => {
        const root = live();
        // the waterfall run is a loop: ignore every signal so only the digest can end the watch
        const ignore = ['loop', 'stall', 'idle', 'overrun', 'short-trip'].flatMap(s => ['--ignore', s]);
        const r = run(root, '--watch', '--exit-on-finding', '--interval', '1', '--digest-every', '0.02', ...ignore);
        expect(r.exitCode).toBe(3);
        const out = r.stdout.toString();
        expect(out).toContain('DIGEST botx');
        expect(out).toContain('last 8 phase runs');
        expect(out).not.toMatch(/^WATCHDOG /m);
    });

    test('--digest-every needs --exit-on-finding and a positive number', () => {
        expect(run(live(), '--watch', '--digest-every', '5').exitCode).toBe(2);
        expect(run(live(), '--watch', '--exit-on-finding', '--digest-every', '0').exitCode).toBe(2);
    });
});

// `--until level:crafting:80` is stored lower case; xpGained keys are title case.
const start = (stop: object): LogEvent => ({
    t: 0,
    type: 'start',
    plan: 'crafting80',
    phases: [{ phase: 'spin', task: 'crafting' }],
    stops: [stop],
});
const cycle = (i: number, xp: Record<string, number>): LogEvent[] => [
    { t: i * 600_000 + 1, type: 'select', phase: 'spin' },
    { t: i * 600_000 + 2, type: 'phase-start', phase: 'spin', index: 0, runId: `r${i}`, logFile: 'x.ndjson' },
    {
        t: i * 600_000 + 500_000,
        type: 'phase-end',
        phase: 'spin',
        runId: `r${i}`,
        status: 'done',
        durationMs: 500_000,
        xpGained: xp,
    },
];

const events = (stop: object, xp: Record<string, number>) => [start(stop), ...[0, 1, 2, 3].flatMap(i => cycle(i, xp))];

describe('goal skills from the run CLI stops', () => {
    const now = 4 * 600_000;
    const signals = (stop: object, xp: Record<string, number>) =>
        check({ events: events(stop, xp), phaseEvents: [], now })
            .map(f => f.signal)
            .filter(s => s === 'loop' || s === 'stall');

    test('rising goal XP is no loop and no stall', () => {
        expect(signals({ kind: 'level', skill: 'crafting', level: 80 }, { Crafting: 6000 })).toEqual([]);
        expect(signals({ kind: 'xp', skill: 'crafting', amount: 1e6 }, { Crafting: 6000 })).toEqual([]);
    });

    test('a phase repeating with XP only in other skills still fires', () => {
        const got = signals({ kind: 'level', skill: 'slayer', level: 60 }, { Attack: 6000 });
        expect(got).toContain('loop');
    });

    test('a phase repeating with no XP at all still fires', () => {
        expect(signals({ kind: 'level', skill: 'crafting', level: 80 }, {})).toContain('loop');
    });
});

const report = (t: number, coins: number): LogEvent => ({
    t,
    type: 'progress',
    stepRuns: { steal: 9 },
    gained: 'Thieving +3336173',
    inventory: { Coins: coins },
});

const other = (t: number, n: number): LogEvent => ({ ...report(t, 1000), inventory: { Coins: 1000, Logs: n } });
const bare = (t: number): LogEvent => ({ t, type: 'progress', stepRuns: { steal: 9 }, gained: 'Thieving +1' });

describe('an item goal banked only when the phase ends', () => {
    const planEvents: LogEvent[] = [
        { t: 0, type: 'start', plan: 'knight-coins', phases: [{ phase: 'thieving', task: 'thieving' }] },
        { t: 1000, type: 'select', phase: 'thieving', planReads: { "bank('Coins')": 43554 } },
        { t: 2000, type: 'phase-start', phase: 'thieving', runId: 'r1' },
    ];
    const now = 2000 + FAST_STALL_MS + 5 * 60_000;
    const stalls = (reports: LogEvent[]) =>
        check({ events: planEvents, phaseEvents: reports, now }).filter(f => f.signal === 'stall');

    test('coins rising in the pack is progress, not a stall', () => {
        expect(stalls([report(60_000, 1000), report(now - 60_000, 81_450)])).toEqual([]);
    });

    test('a pack and bank that do not move still stall', () => {
        expect(stalls([report(60_000, 1000), report(now - 60_000, 1000)]).length).toBe(1);
    });

    describe('a goal of coins held', () => {
        // plans/market-coins.ts as MagicRead played it: 653 to 25,653 coins on Knights, all its XP Thieving
        const reads = { coins: 653, "level('Magic')": 66, "shelf('Magic Guild Store', 'Nature rune')": { count: 890 } };
        const held = planEvents.map(e => (e.type === 'select' ? { ...e, planReads: reads, progress: '653|93|0' } : e));
        const stalled = (reports: LogEvent[]) =>
            check({ events: held, phaseEvents: reports, now }).filter(f => f.signal === 'stall');
        test('rising is progress', () => {
            expect(stalled([report(60_000, 653), report(now - 60_000, 25_653)])).toEqual([]);
        });
        test('standing still stalls, and so do coins that rose long ago', () => {
            expect(stalled([report(60_000, 653), report(now - 60_000, 653)])).toHaveLength(1);
            const rose = [report(60_000, 653), report(90_000, 25_653)];
            expect(stalled([...rose, report(now - 60_000, 25_653)])).toHaveLength(1);
        });
    });

    test('a non-goal item rising still stalls', () => {
        expect(stalls([other(60_000, 1), other(now - 60_000, 20)]).length).toBe(1);
    });

    test('progress events without an inventory stall without throwing', () => {
        expect(stalls([bare(60_000), bare(now - 60_000)]).length).toBe(1);
    });

    test('a pack drop (deposit) then a rise below the earlier peak is progress', () => {
        expect(stalls([report(60_000, 50_000), report(120_000, 0), report(now - 60_000, 30_000)])).toEqual([]);
    });
});

const pos = (s: { x: number; z: number; level: number }) => ({ x: s.x, z: s.z, level: s.level });

describe('the detour signal', () => {
    const FIX = JSON.parse(readFileSync(join(import.meta.dir, '../fixtures/zanaris-walk.json'), 'utf8')) as {
        destination: { x: number; z: number; level: number; tolerance: number };
        samples: { tick: number; x: number; z: number; level: number }[];
    };
    const T0 = 1_000_000;
    const legParams = { area: { x: FIX.destination.x, z: FIX.destination.z, radius: 4, level: 0 } };
    /** The recorded walk as the watchdog sees it: wall time `t` is 200 ms a tick from T0, the ticks and positions are the game's. */
    const legEvents = (task: string, upTo: number, repeated = false): { plan: LogEvent[]; phase: LogEvent[] } => {
        const [first, ...rest] = FIX.samples;
        const wall = (tick: number) => T0 + (tick - first!.tick) * 200;
        return {
            plan: [
                {
                    t: T0 - 100,
                    type: 'start',
                    plan: 'slayer-chaeldar',
                    tickMs: 200,
                    phases: [{ phase: 'restock-zanaris-bank', task, params: legParams }],
                },
                // an earlier trip of the same phase that completed: only then is a long leg a finding
                ...(repeated
                    ? [
                          { t: T0 - 50, type: 'phase-start', phase: 'restock-zanaris-bank', runId: 'r0' },
                          {
                              t: T0 - 40,
                              type: 'phase-end',
                              phase: 'restock-zanaris-bank',
                              runId: 'r0',
                              status: 'done',
                          },
                      ]
                    : []),
                {
                    t: T0,
                    type: 'phase-start',
                    phase: 'restock-zanaris-bank',
                    runId: 'r1',
                    logFile: 'x',
                    tick: first!.tick,
                    pos: pos(first!),
                },
            ],
            phase: [
                { t: T0, type: 'start', params: legParams },
                ...rest
                    .filter(s => s.tick - first!.tick <= upTo)
                    .map(s => ({
                        t: wall(s.tick),
                        type: 'progress',
                        stepRuns: {},
                        gained: '',
                        tick: s.tick,
                        pos: pos(s),
                    })),
            ],
        };
    };
    const detours = (
        task: string,
        upTo: number,
        estimate?: (a: unknown, b: unknown) => number | undefined,
        repeated = true,
    ) => {
        const { plan, phase } = legEvents(task, upTo, repeated);
        const now = Math.max(...phase.map(e => e.t));
        return check({
            events: plan,
            phaseEvents: phase,
            now,
            ...(estimate && { estimate: estimate as never }),
        }).filter(f => f.signal === 'detour');
    };

    test('the Zanaris walk raises detour at its first look with the planner estimate, one finding per phase run', () => {
        const found = detours('bank', 75, () => 543);
        expect(found).toHaveLength(1);
        expect(found[0]).toMatchObject({ signal: 'detour', plan: 'slayer-chaeldar', key: 'detour:r1' });
        expect(found[0]!.evidence).toContain('restock-zanaris-bank (bank)');
        expect(found[0]!.evidence).toContain('(2484,3208) to (3153,9578)');
        expect(found[0]!.evidence).toContain('543 ticks');
    });

    test('with no estimate it comes once 450 game ticks are spent, well before the walk ends at 689', () => {
        expect(detours('bank', 375)).toHaveLength(0);
        const found = detours('bank', 450);
        expect(found).toHaveLength(1);
        expect(found[0]!.detail).toMatchObject({ kind: 'long', elapsedTicks: 450 });
    });

    test('a leg the plan has not run before is not long, however many ticks it has spent', () => {
        expect(detours('bank', 600, undefined, false)).toHaveLength(0);
        expect(detours('bank', 75, () => 543, false)).toHaveLength(0);
    });

    test('a work phase is no leg, and a log from before ticks were written has no signal', () => {
        expect(detours('woodcutting', 600)).toHaveLength(0);
        const { plan, phase } = legEvents('bank', 600);
        const old = plan.map(e =>
            e.type === 'phase-start' ? { t: e.t, type: e.type, phase: e.phase, runId: 'r1' } : e,
        );
        const now = Math.max(...phase.map(e => e.t));
        expect(check({ events: old, phaseEvents: phase, now }).filter(f => f.signal === 'detour')).toHaveLength(0);
    });
});

describe('short-trip: food carried back', () => {
    const PHASES = [
        { phase: 'bank', task: 'bank' },
        { phase: 'walk', task: 'travel' },
        { phase: 'fight', task: 'combat' },
    ];
    interface Trip {
        took: number;
        back: number;
        away: number;
        fight: number;
        xp?: number;
        /** A Slayer task is handed out in it. */
        task?: boolean;
    }
    function log(...trips: Trip[]): LogEvent[] {
        let tick = 0;
        const out: LogEvent[] = [{ t: 0, type: 'start', plan: 'p', phases: PHASES }];
        const phase = (name: string, ticks: number, food: number, xp = 0) => {
            out.push({ t: tick, type: 'select', phase: name, inventory: { Lobster: food } });
            out.push({ t: tick, type: 'phase-start', phase: name, tick });
            tick += ticks;
            const xpGained = xp > 0 ? { Slayer: xp } : {};
            out.push({ t: tick, type: 'phase-end', phase: name, status: 'done', tick, ticks, xpGained });
        };
        phase('bank', 0, 0);
        for (const t of trips) {
            phase('walk', t.away, t.took);
            if (t.task) out.push({ t: tick, type: 'slayer', event: 'assigned', task: { key: 'bats', left: 9 }, tick });
            phase('fight', t.fight, t.took, t.xp ?? 100);
            phase('bank', 0, t.back);
        }
        return out;
    }
    const found = (...trips: Trip[]) =>
        check({ events: log(...trips), now: 9_999 }).filter(f => f.signal === 'short-trip');
    const POOR: Trip = { took: 16, back: 8, away: 100, fight: 100 };

    test('fires at half the food back and half the time away, twice running', () => {
        expect(found(POOR)).toEqual([]);
        expect(found(POOR, POOR)[0]!.evidence).toContain(
            '8 of 16 and 8 of 16 food uneaten and spent 50% and 50% of 200 and 200 ticks walking and banking',
        );
    });
    test.each<[string, Trip]>([
        ['a piece more was eaten', { ...POOR, back: 7 }],
        ['a tick less was spent away', { ...POOR, away: 99 }],
        ['too little food was taken to tell', { ...POOR, took: 5, back: 5 }],
        ['a new task came between', { ...POOR, task: true }],
        ['no work was done: a leg that only travels', { ...POOR, xp: 0 }],
    ])('not when %s', (_, trip) => {
        expect(found(POOR, trip)).toEqual([]);
    });
    test('six pieces are enough to tell', () => {
        expect(found(POOR, { ...POOR, took: 6, back: 3 })).toHaveLength(1);
    });
});

describe('the pace of a leg', () => {
    const slowRun: LogEvent[] = [
        { t: 0, type: 'start', plan: 'p', phases: [{ phase: 'a', task: 'combat' }] },
        { t: 1, type: 'phase-start', phase: 'a', tick: 0 },
        { t: 2, type: 'phase-end', phase: 'a', tick: 1000, status: 'done' },
    ];
    const leg = { ticks: 10, run: 'r' };
    const pace = { leg: 'l', startXp: {}, reference: { legs: { l: [leg] }, kinds: {} } };
    const signals = (p?: object) =>
        check({ events: slowRun, now: 3, ...(p && { pace: { ...pace, ...p } }) }).map(f => f.key);
    test('is judged when it is known, and not said again by a later try', () => {
        expect(signals()).toEqual([]);
        expect(signals({})).toEqual(['lowrate:l']);
        expect(signals({ said: new Set(['lowrate:l']) })).toEqual([]);
    });
});
