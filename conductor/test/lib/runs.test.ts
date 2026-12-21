import { describe, expect, test } from 'bun:test';
import { errorResult } from '../../lib/run-cli';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendRouteEnd, loadResults, selectResults, type TimedResult } from '../../lib/runs';

/** A logged result: `t` when it was written, `partOf` for a plan's phase run. */
const logged = (t: number, task: string, partOf?: string): TimedResult => ({
    ...errorResult({ task, bot: 'tester', params: {}, ...(partOf !== undefined && { partOf }) }, 'r', 1000),
    status: 'done',
    t,
});

// One chop-burn plan whose phases ran woodcutting then firemaking, and a woodcutting run on its own.
const RESULTS = [
    logged(1, 'woodcutting', 'plan-1'),
    logged(2, 'firemaking', 'plan-1'),
    logged(3, 'plan:chop-burn'),
    logged(4, 'woodcutting'),
];
const tasks = (rs: TimedResult[]) => rs.map(r => `${r.t} ${r.task}`);

describe('selectResults', () => {
    test('counts a plan once, by its own result, and leaves its phase runs out', () => {
        expect(tasks(selectResults(RESULTS))).toEqual(['3 plan:chop-burn', '4 woodcutting']);
    });

    test('phases: true counts the phase runs as well', () => {
        expect(tasks(selectResults(RESULTS, { phases: true }))).toEqual([
            '1 woodcutting',
            '2 firemaking',
            '3 plan:chop-burn',
            '4 woodcutting',
        ]);
    });

    test('task and since narrow either way', () => {
        expect(tasks(selectResults(RESULTS, { task: 'woodcutting' }))).toEqual(['4 woodcutting']);
        expect(tasks(selectResults(RESULTS, { task: 'woodcutting', phases: true }))).toEqual([
            '1 woodcutting',
            '4 woodcutting',
        ]);
        expect(tasks(selectResults(RESULTS, { task: 'plan:chop-burn' }))).toEqual(['3 plan:chop-burn']);
        expect(tasks(selectResults(RESULTS, { since: 2, phases: true }))).toEqual([
            '2 firemaking',
            '3 plan:chop-burn',
            '4 woodcutting',
        ]);
    });
});

/** A route leg's plan result: `plan` run as leg `leg` of route run `runId`. */
const leg = (t: number, plan: string, runId: string, legName: string, o: Partial<TimedResult> = {}): TimedResult => ({
    ...logged(t, `plan:${plan}`),
    route: { name: 'grind', runId, leg: legName },
    ...o,
});

// Route run route-1 ran two legs (the second a plan also run on its own at 9), each with a phase run; route-2 one leg.
const ROUTED = [
    logged(1, 'woodcutting', 'p-a'),
    leg(2, 'chop', 'route-1', 'chop', { xpGained: { Woodcutting: 100 }, durationMs: 1000, tickMs: 200 }),
    logged(3, 'mining', 'p-b'),
    leg(4, 'mine', 'route-1', 'mine', {
        status: 'stuck',
        reason: 'no rocks',
        xpGained: { Woodcutting: 5, Mining: 50 },
        durationMs: 3000,
        tickMs: 200,
    }),
    leg(6, 'chop', 'route-2', 'chop'),
    logged(9, 'plan:mine'),
];

describe('selectResults with routes', () => {
    test('counts each route run once, as route:<name>, in place of its legs; plans run on their own stay', () => {
        expect(tasks(selectResults(ROUTED, { routes: true }))).toEqual([
            '4 route:grind',
            '6 route:grind',
            '9 plan:mine',
        ]);
    });

    test("a route's result adds up its legs' game time and XP; with no route end logged, its last leg's failure ended it", () => {
        const [r1] = selectResults(ROUTED, { routes: true });
        expect(r1).toMatchObject({
            task: 'route:grind',
            runId: 'route-1',
            params: {},
            status: 'stuck',
            reason: 'leg mine: no rocks',
            durationMs: 4000,
            tickMs: 200,
            xpGained: { Woodcutting: 105, Mining: 50 },
        });
        expect(r1!.route).toBeUndefined();
        // a plan result's own parts are not a route's
        expect(r1).toMatchObject({ stepRuns: {}, inventoryDelta: {}, screenshots: [] });
        expect(r1).not.toHaveProperty('phases');
    });

    test("the route's logged end decides its status; with none, a last leg that ended done is an error after it", () => {
        const end = { status: 'stopped', kind: 'cap', reason: 'reached ticks:100' };
        const ended = [leg(2, 'chop', 'route-1', 'chop', { routeEnd: end as TimedResult['routeEnd'] })];
        expect(selectResults(ended, { routes: true })[0]).toMatchObject({
            status: 'stopped',
            reason: 'cap: reached ticks:100',
        });
        expect(selectResults([leg(2, 'chop', 'route-1', 'chop')], { routes: true })[0]).toMatchObject({
            status: 'error',
            reason: 'route ended after leg chop with no route RESULT',
        });
    });

    test("legs at another tick length are scaled to the first leg's", () => {
        const mixed = [
            leg(2, 'chop', 'route-1', 'chop', { durationMs: 1000, tickMs: 200 }),
            leg(4, 'mine', 'route-1', 'mine', { durationMs: 1000, tickMs: 400 }),
        ];
        // the second leg's 1000 ms at 400 ms ticks is 500 ms at 200
        expect(selectResults(mixed, { routes: true })[0]).toMatchObject({ durationMs: 1500, tickMs: 200 });
    });

    test("a leg whose tick length was not measured ran at the others'; with none measured the route's is unknown", () => {
        const unknown = { durationMs: 1000, tickMsUnknown: true as const };
        const one = [
            leg(2, 'chop', 'route-1', 'chop', unknown),
            leg(4, 'mine', 'route-1', 'mine', { durationMs: 1000, tickMs: 200 }),
        ];
        expect(selectResults(one, { routes: true })[0]).toMatchObject({ durationMs: 2000, tickMs: 200 });
        const none = selectResults([leg(2, 'chop', 'route-1', 'chop', unknown)], { routes: true })[0]!;
        expect(none).toMatchObject({ durationMs: 1000, tickMsUnknown: true });
        expect(none).not.toHaveProperty('tickMs');
    });

    test('phases: true counts the legs as runs of their plans, and their phase runs, beside the route', () => {
        expect(tasks(selectResults(ROUTED, { routes: true, phases: true }))).toEqual([
            '1 woodcutting',
            '2 plan:chop',
            '3 mining',
            '4 plan:mine',
            '4 route:grind',
            '6 plan:chop',
            '6 route:grind',
            '9 plan:mine',
        ]);
        expect(tasks(selectResults(ROUTED, { routes: true, phases: true, task: 'plan:chop' }))).toEqual([
            '2 plan:chop',
            '6 plan:chop',
        ]);
    });

    test('without routes a leg is a plan run like any other (what --methods counts)', () => {
        expect(tasks(selectResults(ROUTED))).toEqual(['2 plan:chop', '4 plan:mine', '6 plan:chop', '9 plan:mine']);
    });
});

describe('appendRouteEnd and loadResults', () => {
    test("the route's end lands in its last leg run's log and comes back on that log's result", () => {
        const root = mkdtempSync(join(tmpdir(), 'runs-route-'));
        try {
            const dir = join(root, 'conductor/runs/tester');
            mkdirSync(dir, { recursive: true });
            const file = join(dir, 'leg.ndjson');
            writeFileSync(
                file,
                JSON.stringify({ type: 'result', ...leg(2, 'chop', 'route-1', 'chop', { logFile: file }) }) + '\n',
            );
            appendRouteEnd({
                status: 'done',
                stop: { kind: 'complete', reason: 'every leg met its until' },
                legs: [{ logFile: file }, { logFile: null }],
            });
            const { results } = loadResults('tester', root);
            expect(results[0]?.routeEnd).toEqual({
                status: 'done',
                kind: 'complete',
                reason: 'every leg met its until',
            });
            expect(selectResults(results, { routes: true })[0]).toMatchObject({
                task: 'route:grind',
                status: 'done',
                reason: 'complete: every leg met its until',
            });
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
