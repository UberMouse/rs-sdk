import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    applyPlanEvent,
    foldRun,
    type LogEvent,
    newRun,
    openRun,
    planStats,
    summarize,
} from '../../../tools/plan-view/model';

const DIR = join(import.meta.dir, '../../fixtures/plan-view/conductor2');
const PLAN = '2026-10-11T00-21-22-727Z-plan-pottery-craft';
const events = (runId: string): LogEvent[] =>
    readFileSync(join(DIR, `${runId}.ndjson`), 'utf8')
        .trim()
        .split('\n')
        .map(l => JSON.parse(l) as LogEvent);

describe('foldRun, a plan', () => {
    test('a finished plan log from before phase-start: runs named at phase-end, the result ending it', () => {
        const run = foldRun('plan', PLAN, 'conductor2', events(PLAN));
        expect(run.name).toBe('pottery-craft');
        expect(run.state).toBe('ended');
        expect(run.phases.map(p => p.phase)).toEqual([
            'bank-pottery',
            'craft-bowl',
            'craft-pot',
            'fill-bucket',
            'fill-jug',
            'mining',
            'shop-rimmington',
            'shop-lumbridge',
            'prep',
        ]);
        expect(run.selections).toHaveLength(6);
        expect(run.runs.map(r => [r.phase, r.runId, r.status])).toEqual([
            ['shop-lumbridge', '2026-10-11T00-21-22-734Z-shop', 'done'],
            ['shop-rimmington', '2026-10-11T00-21-25-548Z-shop', 'done'],
            ['mining', '2026-10-11T00-22-38-352Z-mining', 'done'],
            ['fill-bucket', '2026-10-11T00-23-21-142Z-fill', 'done'],
            ['craft-pot', '2026-10-11T00-23-55-152Z-crafting', 'done'],
            ['craft-bowl', '2026-10-11T00-25-05-121Z-crafting', 'failed'],
        ]);
        expect(run.runs[1]!.selection).toBe(1);
        expect(run.selections[1]!.inventory).toMatchObject({ Coins: 24, Jug: 2 });
        expect(run.result?.status).toBe('failed');
        expect(run.endedAt).toBe(run.result!.t);
        // Logs before the CLI stamped them have no session or pid.
        expect(run.session).toBeNull();
        expect(run.pid).toBeNull();
        expect(run.sourceCopy).toEndWith(`${PLAN}.plan.ts`);
    });

    test('phase-start names the run while it is open; source carries pid and session', () => {
        const run = newRun('plan', '2026-10-11T01-00-00-000Z-plan-p', 'b');
        expect(run.name).toBe('p');
        expect(run.startedAt).toBe(Date.parse('2026-10-11T01:00:00.000Z'));
        const apply = (e: Record<string, unknown>) => applyPlanEvent(run, { t: 10, ...e } as LogEvent);
        apply({ type: 'source', file: 'f.ts', copy: 'c.plan.ts', pid: 42, session: 's1' });
        apply({ type: 'start', plan: 'p', phases: [{ phase: 'a', task: 'a', params: {} }], requires: [], stops: [] });
        apply({ type: 'select', phase: 'a', checks: { a: 'chosen' }, last: null, inventory: {}, free: 28, bank: null });
        expect(openRun(run)).toMatchObject({ phase: 'a', runId: null, endedAt: null });
        apply({ type: 'phase-start', phase: 'a', index: 0, runId: 'r-a', logFile: '/x/r-a.ndjson' });
        expect(openRun(run)).toMatchObject({ runId: 'r-a', logFile: '/x/r-a.ndjson' });
        expect(run).toMatchObject({ pid: 42, session: 's1', state: 'running' });
        apply({ type: 'phase-end', phase: 'a', runId: 'r-a', status: 'done', reason: 'ok' });
        expect(openRun(run)).toBeNull();
        expect(run.runs[0]).toMatchObject({ status: 'done', reason: 'ok', endedAt: 10 });
    });

    test('a kill ends the phase in progress as the result counts it', () => {
        const run = newRun('plan', 'x-plan-p', 'b');
        const apply = (e: Record<string, unknown>) => applyPlanEvent(run, { t: 5, ...e } as LogEvent);
        apply({ type: 'select', phase: 'a', checks: {}, last: null, inventory: {}, free: 1, bank: null });
        apply({ type: 'phase-start', phase: 'a', index: 0, runId: 'r-a', logFile: 'l' });
        apply({
            type: 'result',
            status: 'error',
            reason: 'killed by SIGINT',
            recent: [{ phase: 'a', runId: 'r-a', logFile: 'l', status: 'error', reason: 'killed by SIGINT' }],
        });
        expect(run.state).toBe('ended');
        expect(run.runs[0]).toMatchObject({ status: 'error', reason: 'killed by SIGINT', endedAt: 5 });
    });
});

describe('task runs', () => {
    test("a task log folds as a run of one phase, the log's own; its result names the plan it was part of", () => {
        const id = '2026-10-11T00-22-38-352Z-mining';
        const run = foldRun('task', id, 'conductor2', events(id));
        expect(run).toMatchObject({ kind: 'task', name: 'mining', state: 'ended', partOf: PLAN, selections: [] });
        expect(run.phases.map(p => [p.phase, p.task])).toEqual([['mining', 'mining']]);
        expect(run.runs).toHaveLength(1);
        expect(run.runs[0]).toMatchObject({ index: 0, phase: 'mining', runId: id, status: 'done', selection: -1 });
        expect(run.runs[0]!.endedAt).toBe(run.result!.t);
        expect(summarize(run)).toMatchObject({ kind: 'task', name: 'mining', phaseRuns: 1, status: 'done' });
    });
});

/** A plan of walk, fish and bank phases, at t (ms) from 0. */
const plan = (extra: Record<string, unknown> = {}) => {
    const run = newRun('plan', '2026-10-11T01-00-00-000Z-plan-p', 'b');
    const apply = (t: number, e: Record<string, unknown>) => applyPlanEvent(run, { t, ...e } as LogEvent);
    apply(0, {
        type: 'start',
        plan: 'p',
        phases: [
            { phase: 'walk', task: 'travel', params: {} },
            { phase: 'fish', task: 'fishing', params: {} },
            { phase: 'bank', task: 'bank', params: {} },
        ],
        requires: [],
        stops: [],
        ...extra,
    });
    const select = (t: number, phase: string) =>
        apply(t, { type: 'select', phase, checks: {}, last: null, inventory: {}, free: 28, bank: null });
    return { run, apply, select };
};

/** The plan() run with `start` fields on its start event, or a tick-rate event after it. */
const ratedPlan = (start: Record<string, unknown>, late?: Record<string, unknown>) => {
    const { run, apply, select } = plan(start);
    if (late) apply(500, { type: 'tick-rate', ...late });
    select(1_000, 'fish');
    apply(61_000, {
        type: 'phase-end',
        status: 'done',
        reason: 'full',
        durationMs: 60_000,
        xpGained: { Fishing: 100 },
    });
    return run;
};

const xpTime = (run: ReturnType<typeof plan>['run']) => planStats(run, 61_000).phases[1]!.xpTimeMs;

describe('planStats at another tick length', () => {
    test('the XP time is game time: doubled at 200 ms, from the start event or a later tick-rate event', () => {
        expect(xpTime(ratedPlan({}))).toBe(60_000);
        expect(xpTime(ratedPlan({ tickMs: 200 }))).toBe(120_000);
        expect(xpTime(ratedPlan({}, { tickMs: 200 }))).toBe(120_000);
        const st = planStats(ratedPlan({ tickMs: 200 }), 61_000);
        expect(st.xpTimeMs).toBe(122_000);
        // wall time is not scaled
        expect(st.phases[1]!.timeMs).toBe(60_000);
    });

    test('a tick length that was not measured gives no time to rate over', () => {
        expect(xpTime(ratedPlan({}, { tickMs: 400, tickMsAssumed: true }))).toBe(0);
        expect(xpTime(ratedPlan({ tickMsUnknown: true }))).toBe(0);
    });
});

describe('planStats', () => {
    test('a running plan: time per phase with the open run, XP over finished runs, and the gaps between', () => {
        const { run, apply, select } = plan();
        select(1_000, 'walk');
        apply(61_000, { type: 'phase-end', status: 'done', reason: 'there', durationMs: 60_000, xpGained: {} });
        select(62_000, 'fish');
        const fishXp = { Fishing: 3000, Cooking: 0 };
        apply(182_000, { type: 'phase-end', status: 'done', reason: 'full', durationMs: 120_000, xpGained: fishXp });
        select(183_000, 'fish');
        // fish's second run is open; now is 243 s in
        const st = planStats(run, 243_000);
        expect(st.phases).toEqual([
            { phase: 'walk', runs: 1, fails: 0, timeMs: 60_000, xp: {}, xpTimeMs: 60_000 },
            { phase: 'fish', runs: 2, fails: 0, timeMs: 180_000, xp: fishXp, xpTimeMs: 120_000 },
            { phase: 'bank', runs: 0, fails: 0, timeMs: 0, xp: null, xpTimeMs: 0 },
        ]);
        expect(st).toMatchObject({
            elapsedMs: 243_000,
            productiveMs: 180_000,
            overheadMs: 60_000,
            unratedMs: 0,
            betweenMs: 3_000,
            xp: { Fishing: 3000, Cooking: 0 },
            // to the end of the last finished run: the open one's 60 s have no XP yet
            xpTimeMs: 183_000,
        });
    });

    test("the open run's XP so far counts, rated over the time to its latest progress", () => {
        const { run, apply, select } = plan();
        select(0, 'walk');
        apply(60_000, { type: 'phase-end', status: 'done', reason: 'there', durationMs: 60_000, xpGained: {} });
        select(60_000, 'fish');
        // fishing since 60 s; its log's latest progress, at 150 s, says +4500; now is 160 s
        const st = planStats(run, 160_000, { xp: { Fishing: 4500 }, at: 150_000 });
        expect(st.phases[1]).toEqual({
            phase: 'fish',
            runs: 1,
            fails: 0,
            timeMs: 100_000,
            xp: { Fishing: 4500 },
            xpTimeMs: 90_000,
        });
        expect(st).toMatchObject({ productiveMs: 100_000, xp: { Fishing: 4500 }, xpTimeMs: 150_000 });
        // without it the open run has no XP yet
        expect(planStats(run, 160_000).phases[1]).toMatchObject({ xp: null, xpTimeMs: 0 });
    });

    test("an ended plan takes each phase's totals from its result", () => {
        const run = foldRun('plan', PLAN, 'conductor2', events(PLAN));
        const st = planStats(run, 0);
        for (const summary of run.result!.phases!) {
            const ps = st.phases.find(p => p.phase === summary.phase)!;
            expect(ps).toMatchObject({ timeMs: summary.durationMs, xp: summary.xpGained });
        }
        expect(st.elapsedMs).toBe(run.endedAt! - run.startedAt);
        expect(st.phases.find(p => p.phase === 'craft-bowl')).toMatchObject({ runs: 1, fails: 1 });
    });
});
