import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotSDK } from '../../../sdk/index';
import { z } from 'zod/v4';
import { readRecording, recordingFile } from '../../core/drivers/recording';
import { defineTask } from '../../lib/task';
import { definePlan, phase, type PlanDef, type PlanResult } from '../../lib/plan';
import { runPlan } from '../../lib/plan/runner';
import { newPlanLegHandles, type PlanLegHandles, runPlanLeg } from '../../lib/plan-leg';
import { rowName } from '../../lib/leg-failures';
import { defineRoute } from '../../lib/route';
import { type RouteResult } from '../../lib/route-result';
import { type LegRun, runRoute } from '../../lib/route-run';
import { openLiveRun } from '../../lib/run-cli';
import { knownTickRate } from '../../lib/tick-rate';
import { replayRun } from '../../tools/lib/replay';
import { chopper, FakeGame, logsOf } from '../core/fake-game';

const dir = mkdtempSync(join(tmpdir(), 'plan-leg-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const logEvents = (file: string) =>
    readFileSync(file, 'utf8')
        .trim()
        .split('\n')
        .map(line => JSON.parse(line) as Record<string, unknown>);

const chopTwice = () =>
    definePlan({
        name: 'chop-twice',
        phases: [phase(chopper({ dropAt: 10 }), {}, { until: v => logsOf(v.state) >= 2 * (v.runs('chopper') + 1) })],
        until: v => v.runs('chopper') >= 2,
    });

const chops = chopper({ dropAt: 99 });
/** Chops until `logs` are held. */
const choppedTo = defineTask({
    name: 'chopped-to',
    description: 'replay fixture with params',
    memory: () => ({ chops: 0, hesitated: false }),
    params: z.object({ logs: z.number() }),
    steps: [
        {
            name: 'enough',
            when: ctx => logsOf(ctx.state()) >= ctx.params.logs,
            run: () => ({ done: 'enough logs' }),
        },
        // They read no params, so the wider ones are theirs too.
        ...(chops.steps as never[]),
    ],
});

/** The fake game as the SDK runPlanLeg drives, with the `waitForTicks` a plan reads late XP through. */
function sdkOf(game: FakeGame): BotSDK {
    const nextTick = () =>
        new Promise(resolve => {
            const off = game.onStateUpdate(s => {
                off();
                resolve(s);
            });
        });
    return Object.assign(game, { waitForTicks: nextTick }) as unknown as BotSDK;
}

/** What a plan's own events say, without the parts that differ from run to run. */
const shape = (events: Record<string, unknown>[]) =>
    events.map(e => ({ type: e.type, phase: e.phase, status: e.status, reason: e.reason }));

/** `plan` run as one leg on a fresh fake game. */
async function playLeg(plan: PlanDef): Promise<PlanResult> {
    const game = new FakeGame();
    const handles = newPlanLegHandles();
    const sdk = sdkOf(game);
    game.start();
    try {
        const result = await runPlanLeg(sdk, plan, {
            bot: 'tester',
            dir,
            runsRoot: dir,
            stops: [],
            tickRate: knownTickRate(200),
            digestEvery: 0,
            safe: { spot: () => null },
            handles,
            killed: () => false,
            onResult: () => {},
            print: () => {},
            warn: () => {},
        });
        return result;
    } finally {
        game.stop();
        handles.watchdog?.finish();
    }
}

describe('runPlanLeg', () => {
    test("logs the plan's own events between its source and its epilogue, as runPlan emits them", async () => {
        // The same plan on the same scripted world, once through runPlan directly.
        const direct: Record<string, unknown>[] = [];
        const bare = new FakeGame();
        bare.start();
        let directResult: PlanResult;
        try {
            directResult = await runPlan(chopTwice(), {
                botName: 'tester',
                runId: 'direct',
                logFile: join(dir, 'direct.ndjson'),
                sinks: { event: e => void direct.push(e), print: () => {}, screenshot: async () => null },
                stops: [],
                state: () => bare.getState(),
                nextTick: () => sdkOf(bare).waitForTicks(1) as Promise<never>,
                newPhaseRun: p => {
                    const run = openLiveRun(bare as unknown as BotSDK, {
                        dir: join(dir, 'direct'),
                        task: p.task.name,
                        bot: 'tester',
                        params: p.params,
                        stops: [],
                        partOf: 'direct',
                        print: () => {},
                        warn: () => {},
                    });
                    return run;
                },
            });
        } finally {
            bare.stop();
        }

        const game = new FakeGame();
        const handles = newPlanLegHandles();
        const held: PlanResult[] = [];
        const sdk = sdkOf(game);
        game.start();
        let result: PlanResult;
        try {
            result = await runPlanLeg(sdk, chopTwice(), {
                bot: 'tester',
                dir,
                runsRoot: dir,
                stops: [],
                tickRate: knownTickRate(200),
                digestEvery: 0,
                safe: { spot: () => null },
                handles,
                killed: () => false,
                onResult: r => void held.push(r),
                epilogue: async (r, append) => {
                    append({ type: 'epilogue', marker: true });
                    return { ...r, epilogue: { marker: true } } as unknown as PlanResult;
                },
                print: () => {},
                warn: () => {},
            });
        } finally {
            game.stop();
            handles.watchdog?.finish();
        }

        expect(result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(result.runId).toEndWith('-plan-chop-twice');
        expect(directResult).toMatchObject({ status: 'done', reason: 'plan until met' });

        const events = logEvents(result.logFile);
        // no plan file: the source names only the process
        expect(events[0]).toMatchObject({ type: 'source', pid: process.pid });
        expect(events.at(-1)).toMatchObject({ type: 'epilogue', marker: true });
        // the plan lint's warnings, then the plan's own events
        const between = events.slice(1, -1);
        const lint = between.findIndex(e => e.type !== 'warning');
        expect(between.slice(0, lint).every(e => e.plan === 'chop-twice')).toBe(true);
        expect(shape(between.slice(lint))).toEqual(shape(direct));

        // the handles hold the plan's log and kill totals; the phase run is closed by the end
        expect(handles.log?.logFile).toBe(result.logFile);
        expect(handles.killPlan?.('x')).toMatchObject({ status: 'error', reason: 'x' });
        expect(handles.current).toBeNull();
        // the plan's own result is held before the epilogue's
        expect(held.map(r => 'epilogue' in r)).toEqual([false, true]);
        // each phase run's log points back at the plan
        const phaseEnds = events.filter(e => e.type === 'phase-end');
        expect(phaseEnds).toHaveLength(2);
        for (const end of phaseEnds) {
            const own = logEvents(join(dir, `${end.runId}.ndjson`)).find(e => e.type === 'result');
            expect(own?.partOf).toBe(result.runId);
        }
    });

    test('a phase with computed params is recorded with what its task was given, and replays', async () => {
        const plan = definePlan({
            name: 'chop-more',
            phases: [phase(choppedTo, v => ({ logs: logsOf(v.state) + 2 }), { name: 'more' })],
            until: v => v.runs('more') >= 2,
        });
        const result = await playLeg(plan);
        expect(result).toMatchObject({ status: 'done', reason: 'plan until met' });
        const ends = logEvents(result.logFile).filter(e => e.type === 'phase-end');
        const recordings = ends.map(e => readRecording(recordingFile(join(dir, `${e.runId}.ndjson`))));
        expect(recordings.map(r => r.header.run.params)).toEqual([{ logs: 2 }, { logs: 4 }]);
        for (const recording of recordings) {
            const report = await replayRun(recording, choppedTo);
            expect(report.divergence).toBeNull();
            expect(report.matched).toBeGreaterThan(0);
            expect(report.replayed).toMatchObject({ status: 'done', reason: 'enough: enough logs' });
        }
    });

    test('computed params that throw end the plan with the phase run logged', async () => {
        const plan = definePlan({
            name: 'chop-none',
            phases: [
                phase(
                    choppedTo,
                    () => {
                        throw new Error('no tree to choose');
                    },
                    { name: 'more' },
                ),
            ],
            until: () => false,
        });
        const result = await playLeg(plan);
        expect(result.status).toBe('error');
        expect(result.reason).toContain('no tree to choose');
        const begun = logEvents(result.logFile).find(e => e.type === 'phase-start');
        expect(readRecording(recordingFile(join(dir, `${begun!.runId}.ndjson`))).header.run.params).toBeUndefined();
    });

    test("the leg's bank record reaches the plan's predicates", async () => {
        const game = new FakeGame();
        const handles = newPlanLegHandles();
        const reads = definePlan({
            name: 'reads-bank',
            phases: [phase(chopper({ dropAt: 10 }), {})],
            until: v => v.bank('Logs') === 5,
        });
        game.start();
        let result: PlanResult;
        try {
            result = await runPlanLeg(sdkOf(game), reads, {
                bot: 'tester',
                dir,
                runsRoot: dir,
                bank: new Map([['Logs', 5]]),
                stops: [],
                tickRate: knownTickRate(200),
                digestEvery: 0,
                safe: { spot: () => null },
                handles,
                killed: () => false,
                onResult: () => {},
                print: () => {},
                warn: () => {},
            });
        } finally {
            game.stop();
            handles.watchdog?.finish();
        }
        expect(result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(result.phases.map(p => p.runs)).toEqual([0]);
    });

    test('a killed run starts no further phase', async () => {
        const game = new FakeGame();
        const handles = newPlanLegHandles();
        game.start();
        let result: PlanResult;
        try {
            result = await runPlanLeg(sdkOf(game), chopTwice(), {
                bot: 'tester',
                dir,
                runsRoot: dir,
                stops: [],
                tickRate: knownTickRate(200),
                digestEvery: 0,
                safe: { spot: () => null },
                handles,
                killed: () => true,
                onResult: () => {},
                print: () => {},
                warn: () => {},
            });
        } finally {
            game.stop();
            handles.watchdog?.finish();
        }
        expect(result.reason).toContain('the run was killed');
        expect(logEvents(result.logFile).filter(e => e.type === 'phase-end')).toEqual([]);
    });

    test("as a route leg: its log names the route, and the route RESULT's row has the leg's timeShare and floorCheck", async () => {
        const game = new FakeGame();
        const sdk = sdkOf(game);
        const legs: PlanLegHandles[] = [];
        // a method world.json lacks: the floor check rates it without loading the world (a short run is skipped)
        const plan = { ...chopTwice(), method: 'no-such-method' };
        const route = defineRoute({
            name: 'r',
            legs: [{ name: 'chop', plan: 'chop-twice', until: v => v.inv('Logs') >= 2 }],
        });
        const runLeg = (lr: LegRun) => {
            const handles = newPlanLegHandles();
            legs.push(handles);
            return runPlanLeg(sdk, lr.def, {
                bot: 'tester',
                dir,
                runsRoot: dir,
                route: { name: 'r', runId: 'route-1', leg: rowName(lr) },
                stops: lr.stops,
                tickRate: knownTickRate(200),
                digestEvery: 0,
                safe: { spot: () => null },
                handles,
                killed: () => false,
                onResult: () => {},
                print: () => {},
                warn: () => {},
            });
        };
        game.start();
        let r: RouteResult;
        try {
            r = await runRoute(route, {
                bot: 'tester',
                stops: [],
                plan: () => plan,
                readState: () => game.getState(),
                runLeg,
                runPrep: runLeg,
                appendJournal: () => {},
            });
        } finally {
            game.stop();
            for (const h of legs) h.watchdog?.finish();
        }
        expect(r.stop.kind).toBe('complete');
        const [row] = r.legs;
        expect(row?.timeShare?.total).toBeGreaterThan(0);
        expect(row?.floorCheck).toMatchObject({ method: 'no-such-method', skipped: expect.any(String) });
        const events = logEvents(row!.logFile!);
        const tag = { name: 'r', runId: 'route-1', leg: 'chop' };
        expect(events.find(e => e.type === 'source')?.route).toEqual(tag);
        expect(events.find(e => e.type === 'result')?.route).toEqual(tag);
        // only those two: the phase runs' logs and the plan's other events are as a plan's
        expect(events.filter(e => e.route !== undefined).map(e => e.type)).toEqual(['source', 'result']);
    });
});
