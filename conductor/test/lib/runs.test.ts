import { describe, expect, test } from 'bun:test';
import { errorResult } from '../../lib/run-cli';
import { selectResults, type TimedResult } from '../../lib/runs';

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

    test("a route's result adds up its legs' game time and XP and ends as its last leg did", () => {
        const [r1] = selectResults(ROUTED, { routes: true });
        expect(r1).toMatchObject({
            task: 'route:grind',
            runId: 'route-1',
            params: {},
            status: 'stuck',
            reason: 'no rocks',
            durationMs: 4000,
            tickMs: 200,
            xpGained: { Woodcutting: 105, Mining: 50 },
        });
        expect(r1!.route).toBeUndefined();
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
