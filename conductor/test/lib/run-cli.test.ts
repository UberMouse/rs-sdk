import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUILD, buildOf } from '../../lib/build';
import type { BotSDK } from '../../../sdk/index';
import { readRecording, recordingFile } from '../../core/drivers/recording';
import { ReplayDriver } from '../../core/drivers/replay';
import { definePlan, phase } from '../../lib/plan';
import { runPlan } from '../../lib/plan/runner';
import { replayRun } from '../../tools/lib/replay';
import {
    conductorSession,
    errorResult,
    lintRoute,
    type LiveRun,
    loadPlan,
    loadRoute,
    loadRoutePlans,
    openLiveRun,
    openRunLog,
    parseRunArgs,
    ResultLine,
    runsDir,
    sourceEvent,
} from '../../lib/run-cli';
import type { TaskResult } from '../../lib/task';
import type { TickRateSource } from '../../lib/tick-rate';
import * as util from '../../lib/util';
import { chopper, FakeGame, logsOf } from '../core/fake-game';
import { REPO_ROOT } from '../../lib/env';
import type { PlanView } from '../../lib/plan';
import { defineRoute } from '../../lib/route';
import chopPlan from '../fixtures/plans/chop';

const FIXTURES = join(import.meta.dir, '../fixtures/plans');

const logEvents = (file: string) =>
    readFileSync(file, 'utf8')
        .trim()
        .split('\n')
        .map(line => JSON.parse(line) as Record<string, unknown>);

const noRecorderWarnings = (msg: string) => {
    throw new Error(`unexpected recorder warning: ${msg}`);
};

describe('parseRunArgs', () => {
    test('--go-on goes with a route that runs legs', () => {
        expect(parseRunArgs(['bot1', '--route', 'r', '--go-on'])).toMatchObject({ args: { goOn: true } });
        expect(parseRunArgs(['bot1', '--route', 'r', '--go-on']).error).toBeUndefined();
        expect(parseRunArgs(['bot1', '--route', 'r', '--go-on', '--check']).error).toContain('--go-on');
        expect(parseRunArgs(['bot1', '--plan', 'p.ts', '--go-on']).error).toContain('go with --route');
        expect(parseRunArgs(['bot1', '--route', 'r', '--go-on', '--looked'])).toMatchObject({ args: { looked: true } });
        expect(parseRunArgs(['bot1', '--route', 'r', '--looked']).error).toContain('--go-on');
    });

    test('a task run, as before', () => {
        expect(
            parseRunArgs(['bot1', 'woodcutting', '--params', '{"tree":"oak"}', '--until', 'minutes:2', '--takeover']),
        ).toEqual({
            args: {
                bot: 'bot1',
                task: 'woodcutting',
                plan: null,
                params: { tree: 'oak' },
                stops: [{ kind: 'minutes', minutes: 2 }],
                takeover: true,
                digestEvery: 10,
                journal: null,
            },
        });
    });

    test('--digest-every sets the plan digest interval, 0 turns it off, a bad value is a usage error', () => {
        expect(parseRunArgs(['bot1', '--plan', 'p.ts', '--digest-every', '2']).args.digestEvery).toBe(2);
        expect(parseRunArgs(['bot1', '--plan', 'p.ts', '--digest-every', '0']).args.digestEvery).toBe(0);
        expect(parseRunArgs(['bot1', '--plan', 'p.ts', '--digest-every', 'x']).error).toContain('--digest-every');
        expect(parseRunArgs(['bot1', '--plan', 'p.ts', '--digest-every']).error).toContain('--digest-every');
    });

    test('a plan run', () => {
        expect(parseRunArgs(['bot1', '--plan', 'p.ts', '--until', 'minutes:2'])).toEqual({
            args: {
                bot: 'bot1',
                task: '',
                plan: 'p.ts',
                params: {},
                stops: [{ kind: 'minutes', minutes: 2 }],
                takeover: false,
                digestEvery: 10,
                journal: null,
            },
        });
    });

    test.each([
        [['bot1', 'woodcutting', '--plan', 'p.ts'], '--plan and a <task> are mutually exclusive'],
        [['bot1', '--plan', 'p.ts', 'woodcutting'], '--plan and a <task> are mutually exclusive'],
        [['--plan', 'p.ts'], 'expected <bot> --plan <file>'],
        [['bot1', '--plan'], '--plan needs a file'],
        [['bot1', '--plan', 'a.ts', '--plan', 'b.ts'], '--plan given twice'],
        [['bot1', '--plan', 'p.ts', '--params', '{}'], "--params is for a task; a plan's params are in its file"],
        [['bot1'], 'expected <bot> <task>'],
        [['bot1', 'woodcutting', '--nope'], 'unknown flag --nope'],
        [
            ['bot1', 'woodcutting', '--objective', 'O'],
            '--objective and --journal go together (--objective <title> --journal <abs path>)',
        ],
        [
            ['bot1', 'woodcutting', '--retry'],
            '--from, --check, --retry, --go-on, --looked, --not-ironman, --any-client, --any-gateway, --any-xp-rate and --shadow go with --route',
        ],
        [
            ['bot1', '--plan', 'p.ts', '--retry'],
            '--from, --check, --retry, --go-on, --looked, --not-ironman, --any-client, --any-gateway, --any-xp-rate and --shadow go with --route',
        ],
        [['bot1', '--route', 'r', '--check', '--retry'], '--retry runs a leg; --check acts on nothing'],
        [
            ['bot1', '--plan', 'p.ts', '--shadow'],
            '--from, --check, --retry, --go-on, --looked, --not-ironman, --any-client, --any-gateway, --any-xp-rate and --shadow go with --route',
        ],
        [['bot1', '--route', 'r', '--shadow'], '--shadow needs --journal <abs path>'],
        [
            ['bot1', 'woodcutting', '--journal', '/a/j.jsonl'],
            '--objective and --journal go together (--objective <title> --journal <abs path>)',
        ],
        [['bot1', 'woodcutting', '--objective', 'O', '--journal', 'j.jsonl'], '--journal needs an absolute path'],
    ])('%j is a usage error', (argv, error) => {
        expect(parseRunArgs(argv).error).toBe(error);
    });

    test('--shadow with --route and an explicit --journal parses, its objective the route default', () => {
        const { args, error } = parseRunArgs(['s1', '--route', 'r', '--shadow', '--journal', '/j/shadow.jsonl']);
        expect(error).toBeUndefined();
        expect(args).toMatchObject({
            bot: 's1',
            route: 'r',
            shadow: true,
            journal: { objective: '', file: '/j/shadow.jsonl' },
        });
    });

    test('a usage error keeps what parsed before it, for the error RESULT', () => {
        const { args, error } = parseRunArgs(['bot1', 'woodcutting', '--params', '{"a":1}', '--until', 'bogus']);
        expect(error).toBeDefined();
        expect(args).toMatchObject({ bot: 'bot1', task: 'woodcutting', params: { a: 1 } });
    });
});

describe('parseRunArgs --route', () => {
    test('a route run, with --from and a ticks stop', () => {
        expect(parseRunArgs(['bot1', '--route', 'r.ts', '--from', 'leg-b', '--until', 'ticks:100'])).toEqual({
            args: {
                bot: 'bot1',
                task: '',
                plan: null,
                route: 'r.ts',
                from: 'leg-b',
                params: {},
                stops: [{ kind: 'ticks', ticks: 100 }],
                takeover: false,
                digestEvery: 10,
                journal: null,
            },
        });
    });

    test('--check marks a read-only route run', () => {
        expect(parseRunArgs(['bot1', '--route', 'r', '--check']).args).toMatchObject({ route: 'r', check: true });
    });

    test('--retry goes with a route run', () => {
        const parsed = parseRunArgs(['bot1', '--route', 'r', '--retry']);
        expect(parsed.error).toBeUndefined();
        expect(parsed.args).toMatchObject({ route: 'r', retry: true });
        expect(parseRunArgs(['bot1', '--route', 'r']).args.retry).toBeUndefined();
    });

    test("a route's journal objective may be left to the route's name ('' until it loads)", () => {
        expect(parseRunArgs(['bot1', '--route', 'r', '--journal', '/a/j.jsonl']).args.journal).toEqual({
            objective: '',
            file: '/a/j.jsonl',
        });
        expect(
            parseRunArgs(['bot1', '--route', 'r', '--objective', 'O', '--journal', '/a/j.jsonl']).args.journal,
        ).toEqual({ objective: 'O', file: '/a/j.jsonl' });
    });

    test.each([
        [['bot1', '--route', 'r', '--params', '{}'], "--params is for a task; a route's params are in its legs"],
        [['bot1', '--route', 'r', '--plan', 'p.ts'], '--route and --plan are mutually exclusive'],
        [['bot1', '--plan', 'p.ts', '--route', 'r'], '--route and --plan are mutually exclusive'],
        [['bot1', 'woodcutting', '--route', 'r'], '--route and a <task> are mutually exclusive'],
        [['bot1', '--route', 'r', 'woodcutting'], '--route and a <task> are mutually exclusive'],
        [['--route', 'r'], 'expected <bot> --route <file>'],
        [['bot1', '--route'], '--route needs a file or a route name'],
        [['bot1', '--route', 'a', '--route', 'b'], '--route given twice'],
        [['bot1', '--route', 'r', '--from'], '--from needs a leg name'],
        [['bot1', '--route', 'r', '--until', 'minutes:5'], '--route stops are game time: ticks:<n>, not minutes'],
        [
            ['bot1', 'woodcutting', '--from', 'a'],
            '--from, --check, --retry, --go-on, --looked, --not-ironman, --any-client, --any-gateway, --any-xp-rate and --shadow go with --route',
        ],
        [
            ['bot1', 'woodcutting', '--check'],
            '--from, --check, --retry, --go-on, --looked, --not-ironman, --any-client, --any-gateway, --any-xp-rate and --shadow go with --route',
        ],
        [
            ['bot1', '--plan', 'p.ts', '--check'],
            '--from, --check, --retry, --go-on, --looked, --not-ironman, --any-client, --any-gateway, --any-xp-rate and --shadow go with --route',
        ],
        [
            ['bot1', '--plan', 'p.ts', '--from', 'a'],
            '--from, --check, --retry, --go-on, --looked, --not-ironman, --any-client, --any-gateway, --any-xp-rate and --shadow go with --route',
        ],
        [
            ['bot1', 'woodcutting', '--journal', '/a/j.jsonl'],
            '--objective and --journal go together (--objective <title> --journal <abs path>)',
        ],
    ])('%j is a usage error', (argv, error) => {
        expect(parseRunArgs(argv).error).toBe(error);
    });
});

describe('loadRoute and its plans', () => {
    const SMOKE = 'conductor/test/fixtures/routes/smoke.ts';

    test('loads a route by path, checked by defineRoute, and the draft its fail leg names', async () => {
        const { def, path } = await loadRoute(SMOKE, REPO_ROOT);
        expect(path).toBe(join(REPO_ROOT, SMOKE));
        expect(def.name).toBe('smoke-route');
        const { plans, errors } = await loadRoutePlans(def, REPO_ROOT);
        expect(errors).toEqual([]);
        // the task legs need no plan file
        expect([...plans.keys()].map(l => l.name)).toEqual(['fail']);
        expect(plans.get(def.legs[2]!)?.def.name).toBe('needs-missing');
        expect(plans.get(def.legs[2]!)?.source).toContain('Dragon longsword');
        expect(lintRoute(def, plans).errors).toEqual([]);
    });

    test('a missing route names where a route name is looked for', async () => {
        await expect(loadRoute('no-such-route', REPO_ROOT)).rejects.toThrow(
            'no route file no-such-route (a path, or a name under conductor/routes/)',
        );
    });

    test('a module whose default export is not a route is refused', async () => {
        await expect(loadRoute(join(FIXTURES, 'chop.ts'), REPO_ROOT)).rejects.toThrow(
            'does not default-export a route',
        );
    });

    test('a plan that does not load is reported, and the lint refuses it as unknown-plan; a warning only warns', async () => {
        const route = defineRoute({
            name: 'r',
            legs: [
                { name: 'a', plan: 'no-such-plan', until: v => v.level('Attack') >= 2 },
                { name: 'b', draft: join(FIXTURES, 'chop.ts'), until: v => v.inv('Logs') >= 5 },
            ],
        });
        const { plans, errors } = await loadRoutePlans(route, REPO_ROOT);
        expect(errors).toEqual([expect.stringContaining('a (no-such-plan): no plan file')]);
        const lint = lintRoute(route, plans);
        expect(lint.errors).toEqual([expect.stringMatching(/^unknown-plan: leg "a"/)]);
        expect(lint.warnings).toContainEqual(expect.stringMatching(/^inv-until: leg "b"/));
        // a live start refuses the same, and says what costs nothing to find
        const live = lintRoute(route, plans, { live: true });
        expect(live.errors).toEqual(lint.errors);
        expect(live.warnings).toContainEqual(expect.stringMatching(/^inv-until: leg "b"/));
    });

    test('a live start leaves out the checks that read the text of the plans', () => {
        const chop = { name: 'c', draft: 'chop.ts', until: (v: PlanView) => v.level('Woodcutting') >= 5 };
        const route = defineRoute({ name: 'r', legs: [chop] });
        const leg = route.legs[0]!;
        const source = '// run it with --until minutes: 30';
        const plans = new Map([[leg, { def: chopPlan, path: 'chop.ts', source }]]);
        const said = (live: boolean) => lintRoute(route, plans, { live }).warnings.join('\n');
        expect(said(false)).toContain('coverage-minutes-stop');
        expect(said(true)).not.toContain('coverage-');
    });
});

describe('loadPlan', () => {
    // A draft where the task-runner writes one, inside the gitignored run artifacts.
    const draftDir = join(runsDir(`.test-${process.pid}`), 'plans');
    afterAll(() => rmSync(join(draftDir, '..'), { recursive: true, force: true }));

    test('loads a plan that imports through @conductor/*, relative to the cwd', async () => {
        const { def, path } = await loadPlan('chop.ts', FIXTURES);
        expect(def.name).toBe('chop');
        expect(def.phases.map(p => p.task.name)).toEqual(['woodcutting']);
        expect(path).toBe(join(FIXTURES, 'chop.ts'));
    });

    test('resolves @conductor/* from a draft under conductor/runs/<bot>/plans/', async () => {
        mkdirSync(draftDir, { recursive: true });
        writeFileSync(join(draftDir, 'draft.ts'), readFileSync(join(FIXTURES, 'chop.ts')));
        const { def } = await loadPlan(join(draftDir, 'draft.ts'));
        expect(def.name).toBe('chop');
    });

    test('a module whose default export is not a plan is refused, naming the file', async () => {
        await expect(loadPlan('not-a-plan.ts', FIXTURES)).rejects.toThrow(
            'not-a-plan.ts does not default-export a plan (export default definePlan(...))',
        );
    });

    test('a missing file is refused, naming it', async () => {
        await expect(loadPlan('nope.ts', FIXTURES)).rejects.toThrow('no plan file nope.ts');
    });
});

describe('a plan whose phases run on openLiveRun', () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-cli-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    test("each phase's recording replays to its result, with the plan's clock read through its driver", async () => {
        const game = new FakeGame();
        const plan = definePlan({
            name: 'chop-twice',
            // Two more logs each run.
            phases: [
                phase(chopper({ dropAt: 10 }), {}, { until: v => logsOf(v.state) >= 2 * (v.runs('chopper') + 1) }),
            ],
            until: v => v.runs('chopper') >= 2,
        });
        let current: LiveRun | null = null;
        const runs: LiveRun[] = [];
        game.start();
        try {
            const result = await runPlan(plan, {
                botName: 'tester',
                runId: 'plan-1',
                logFile: join(dir, 'plan-1.ndjson'),
                sinks: { event: () => {}, print: () => {}, screenshot: async () => null },
                // A `minutes:` stop, so the plan reads the clock on every check of every phase.
                stops: [{ kind: 'minutes', minutes: 60 }],
                state: () => game.getState(),
                // As run-task passes it.
                now: () => current?.driver.now() ?? Date.now(),
                newPhaseRun: p => {
                    const run = openLiveRun(game as unknown as BotSDK, {
                        dir,
                        task: p.task.name,
                        bot: 'tester',
                        params: p.params,
                        stops: [],
                        partOf: 'plan-1',
                        print: () => {},
                        warn: noRecorderWarnings,
                    });
                    current = run;
                    runs.push(run);
                    return {
                        ...run,
                        close: () => {
                            run.close();
                            current = null;
                        },
                    };
                },
            });
            expect(result).toMatchObject({ status: 'done', reason: 'plan until met' });
        } finally {
            game.stop();
        }

        expect(runs).toHaveLength(2);
        for (const run of runs) {
            const logged = logEvents(run.logFile).find(e => e.type === 'result');
            const { type: _type, t: _t, build, ...phaseResult } = logged!;
            expect(build).toBe(BUILD);
            expect(phaseResult).toMatchObject({ status: 'done', reason: 'until met', partOf: 'plan-1' });

            const recording = readRecording(recordingFile(run.logFile));
            expect(recording.header.run).toMatchObject({ partOf: 'plan-1', build: BUILD });
            expect(recording.records.find(r => r.k === 'end')).toMatchObject({ ran: phaseResult.ran });
            const clockReads = spyOn(ReplayDriver.prototype, 'now');
            let report;
            try {
                report = await replayRun(recording, chopper({ dropAt: 10 }));
                // The replay's externalStop reads no clock, so the plan's must have read none of its own live.
                const recorded = recording.records.reduce((n, r) => n + (r.w?.length ?? 0), 0);
                expect(clockReads).toHaveBeenCalledTimes(recorded);
            } finally {
                clockReads.mockRestore();
            }
            expect(report.divergence).toBeNull();
            // Duration included: every clock read the phase made live is one the replay reads back.
            expect(report.replayed).toEqual(phaseResult as unknown as TaskResult);
        }
    });

    test("kill writes an error result to the run's log unless its own result is there, and closes the recording", () => {
        const game = new FakeGame();
        const open = () =>
            openLiveRun(game as unknown as BotSDK, {
                dir,
                task: 'chopper',
                bot: 'tester',
                params: { a: 1 },
                stops: [],
                partOf: 'plan-9',
                print: () => {},
                warn: noRecorderWarnings,
            });

        const killed = open();
        const r = killed.kill('killed by SIGTERM', 1234);
        expect(r).toEqual({
            ...errorResult(
                { task: 'chopper', bot: 'tester', params: { a: 1 }, partOf: 'plan-9', tickEnd: false },
                'killed by SIGTERM',
                1234,
                killed,
            ),
            ran: {},
        });
        expect(logEvents(killed.logFile).filter(e => e.type === 'result')).toEqual([
            { t: expect.any(Number), type: 'result', ...r, build: BUILD },
        ]);
        expect(readRecording(recordingFile(killed.logFile)).truncated).toBe(true);
        // The run's own result, ending after the kill, is not logged as a second run.
        killed.sinks.event({ type: 'result', status: 'done', reason: 'late' });
        expect(logEvents(killed.logFile).filter(e => e.type === 'result')).toEqual([
            { t: expect.any(Number), type: 'result', ...r, build: BUILD },
        ]);
        killed.close();

        const finished = open();
        finished.sinks.event({ type: 'result', status: 'done', reason: 'ok' });
        expect(finished.kill('killed by SIGINT')).toMatchObject({ runId: '', logFile: '' });
        expect(logEvents(finished.logFile).filter(e => e.type === 'result')).toHaveLength(1);
        finished.close();
    });

    test('a kill before the tick length is measured still says the client publishes at the end of the tick', () => {
        const game = new FakeGame();
        game.state = { ...game.state, tickEnd: true };
        const run = openLiveRun(game as unknown as BotSDK, {
            dir,
            task: 'chopper',
            bot: 'tester',
            params: {},
            stops: [],
            print: () => {},
            warn: noRecorderWarnings,
        });
        expect(run.kill('killed by SIGTERM')).toMatchObject({ tickEnd: true });
        expect(readRecording(recordingFile(run.logFile)).header.run.tickEnd).toBe(true);
        run.close();
    });

    const recorded = (known: TickRateSource['known'], state: object) => {
        const game = new FakeGame();
        game.state = { ...game.state, ...state };
        const run = openLiveRun(game as unknown as BotSDK, {
            dir,
            task: 'chopper',
            bot: 'tester',
            params: {},
            stops: [],
            tickRate: { get: () => undefined, done: Promise.resolve({}), known },
            print: () => {},
            warn: noRecorderWarnings,
        });
        const result = run.kill('killed by SIGTERM');
        const { run: header } = readRecording(recordingFile(run.logFile)).header;
        run.close();
        expect([result.tickEnd, result.prayersPaired]).toEqual([header.tickEnd, header.prayersPaired]);
        return [header.tickEnd, header.prayersPaired];
    };

    test("a run records its client's settings at once: off, on, and nothing where a setting is not known", () => {
        expect(recorded({ prayersPaired: false }, {})).toEqual([false, false]);
        expect(recorded({ prayersPaired: true }, { tickEnd: true })).toEqual([true, true]);
        expect(recorded({}, { tickEnd: true })).toEqual([true, undefined]);
    });

    test.each([
        ['--any-client', 'anyClient'],
        ['--any-gateway', 'anyGateway'],
        ['--any-xp-rate', 'anyXpRate'],
    ] as const)('%s goes with --route only', (flag, key) => {
        expect(parseRunArgs(['b', '--route', 'r', flag]).args[key]).toBe(true);
        expect(parseRunArgs(['b', '--route', 'r']).args[key]).toBeUndefined();
        expect(parseRunArgs(['b', 'chop', flag]).error).toContain(flag);
    });

    test('two runs of one task opened in the same millisecond get their own logs', () => {
        const game = new FakeGame();
        const open = () =>
            openLiveRun(game as unknown as BotSDK, {
                dir,
                task: 'chopper',
                bot: 'tester',
                params: {},
                stops: [],
                print: () => {},
                warn: noRecorderWarnings,
            });
        const stamp = spyOn(util, 'fileStamp');
        try {
            stamp.mockReturnValueOnce('same-ms').mockReturnValueOnce('same-ms').mockReturnValueOnce('next-ms');
            const first = open();
            const second = open();
            expect(first.runId).toBe('same-ms-chopper');
            expect(second.runId).toBe('next-ms-chopper');
            first.close();
            second.close();
        } finally {
            stamp.mockRestore();
        }
    });
});

test('a build is the commit checked out, dirty when a tracked file other than notes differs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'build-'));
    const git = (...args: string[]) =>
        Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir });
    try {
        expect(buildOf(dir)).toBe('unknown');
        git('init', '-q');
        writeFileSync(join(dir, 'a.ts'), '1');
        writeFileSync(join(dir, 'notes.md'), '1');
        git('add', '.');
        git('commit', '-qm', 'one');
        const clean = buildOf(dir);
        expect(clean).toMatch(/^[0-9a-f]{9}$/);
        writeFileSync(join(dir, 'notes.md'), '2');
        writeFileSync(join(dir, 'untracked.ts'), '1');
        expect(buildOf(dir)).toBe(clean);
        writeFileSync(join(dir, 'a.ts'), '2');
        expect(buildOf(dir)).toBe(`${clean} dirty`);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

describe('the one RESULT', () => {
    test('a log takes its first result and drops any later one', () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-cli-log-'));
        try {
            const log = openRunLog(dir, 'run-1');
            log.append({ type: 'start' });
            expect(log.ended).toBe(false);
            log.append({ type: 'result', status: 'error', reason: 'killed by SIGINT' });
            log.append({ type: 'result', status: 'done', reason: 'plan until met' });
            log.append({ type: 'after' });
            expect(log.ended).toBe(true);
            expect(logEvents(log.logFile).map(e => `${e.type} ${e.reason ?? ''}`.trim())).toEqual([
                'start',
                'result killed by SIGINT',
                'after',
            ]);
            expect(logEvents(log.logFile).map(e => e.build)).toEqual([BUILD, BUILD, undefined]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the process prints one RESULT line: the first, whichever it is', () => {
        const lines: string[] = [];
        const line = new ResultLine(l => lines.push(l));
        const base = { task: 't', bot: 'b', params: {} };
        const killed = errorResult(base, 'killed by SIGINT', 5);
        expect(line.printed).toBeNull();
        expect(line.print(killed)).toBe(true);
        expect(line.print(errorResult(base, 'killed by SIGTERM', 6))).toBe(false);
        expect(line.print({ ...killed, status: 'done', reason: 'ran' })).toBe(false);
        expect(line.printed).toBe(killed);
        expect(lines).toEqual([`RESULT ${JSON.stringify({ ...killed, build: BUILD })}`]);
    });
});

describe('conductorSession', () => {
    const root = mkdtempSync(join(tmpdir(), 'session-'));
    afterAll(() => rmSync(root, { recursive: true, force: true }));

    test("the CLI's own session wins, then the durable state's, else null", () => {
        expect(conductorSession({}, root)).toBeNull();
        mkdirSync(join(root, '.durable-state'), { recursive: true });
        writeFileSync(join(root, '.durable-state/state.json'), JSON.stringify({ sessionId: 'from-state' }));
        expect(conductorSession({}, root)).toBe('from-state');
        expect(conductorSession({ CLAUDE_CODE_SESSION_ID: 'from-env' }, root)).toBe('from-env');
        writeFileSync(join(root, '.durable-state/state.json'), '{not json');
        expect(conductorSession({}, root)).toBeNull();
        writeFileSync(join(root, '.durable-state/state.json'), JSON.stringify({ sessionId: '' }));
        expect(conductorSession({}, root)).toBeNull();
    });

    test("a plan log's source event names the plan, its copy, this process and its session", () => {
        expect(
            sourceEvent({ file: 'plans/p.ts', copy: 'runs/x.plan.ts' }, { CLAUDE_CODE_SESSION_ID: 's' }, root),
        ).toEqual({
            type: 'source',
            file: 'plans/p.ts',
            copy: 'runs/x.plan.ts',
            pid: process.pid,
            session: 's',
        });
    });

    test("a task run's source event names only this process and its session", () => {
        expect(sourceEvent(null, { CLAUDE_CODE_SESSION_ID: 's' }, root)).toEqual({
            type: 'source',
            pid: process.pid,
            session: 's',
        });
    });
});
