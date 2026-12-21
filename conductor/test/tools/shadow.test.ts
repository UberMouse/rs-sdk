import { describe, expect, test } from 'bun:test';
import type { Fingerprint } from '../../lib/fingerprint';
import type { JournalLine } from '../../lib/journal';
import type { Leg, RouteLegRow, RouteResult, RouteStatusUpdate, RouteStopKind } from '../../lib/route';
import type { RouteStatusFile } from '../../lib/route-status';
import type { ShadowRun } from '../../lib/shadow';
import { lastResult, type ShadowEffects, type ShadowOptions, shadowLoop } from '../../tools/shadow';

const LEGS = ['a', 'b', 'c', 'd'];
const ROUTE = { name: 'r', legs: LEGS.map(name => ({ name, plan: `${name}-plan`, until: () => false }) as Leg) };
const NOW = new Date('2026-12-22T10:00:00.000Z');

const fp = (leg: string, ore: number): Fingerprint => ({
    afterLeg: leg,
    levels: {},
    items: { Ore: { need: 10, held: ore, worn: 0, bank: null } },
    requires: {},
    pos: { x: 0, z: 0, floor: 0 },
});

const update = (leg: number, status: RouteStatusUpdate['status'], fingerprint?: Fingerprint): RouteStatusUpdate => ({
    route: 'r',
    leg,
    legName: LEGS[leg]!,
    status,
    startTick: 1000,
    updatedAtTick: 1000,
    ...(fingerprint && { fingerprint }),
});
const file = (u: RouteStatusUpdate): RouteStatusFile => ({ ...u, pid: 1, updatedAt: '' });

const row = (leg: string, o: Partial<RouteLegRow> = {}): RouteLegRow => ({
    leg,
    plan: `${leg}-plan`,
    status: 'done',
    ticks: 500,
    ticksIdle: 0,
    runId: `run-${leg}`,
    logFile: `/runs/run-${leg}.ndjson`,
    reason: 'plan until met',
    xpGained: {},
    timeShare: null,
    ...o,
});

/** A shadow run of leg `leg` ending `kind` (stop leg `stopLeg`), its status the leg's end with `fingerprint`. */
function shadowRun(
    leg: number,
    kind: RouteStopKind,
    o: { stopLeg?: string; row?: Partial<RouteLegRow>; fingerprint?: Fingerprint; reason?: string } = {},
): Omit<ShadowRun, 'status'> & { status: RouteStatusFile | null } {
    const ran = row(LEGS[leg]!, o.row);
    const result: RouteResult = {
        task: 'route:r',
        status: kind === 'shadow-leg' ? 'done' : kind === 'shadow-cap' ? 'stopped' : 'failed',
        bot: 'shadow1',
        tickMs: 100,
        stop: { kind, leg: o.stopLeg ?? LEGS[leg]!, reason: o.reason ?? 'r', resume: 'rerun the same command' },
        legs: [ran],
        ticks: ran.ticks,
        idleTicksBetweenLegs: 0,
        watchdog: [],
    };
    const end = update(leg, ran.status === 'skipped' ? 'done' : ran.status, o.fingerprint);
    return {
        result,
        status: {
            route: 'r',
            routeEnded: kind,
            routeStatus: result.status,
            stopLeg: result.stop.leg,
            reason: result.stop.reason,
            lastLeg: end,
            pid: 1,
            updatedAt: '',
        },
    };
}

const macrotask = () => new Promise(r => setTimeout(r, 0));

/**
 * A scripted world for the loop: main's status is whatever `world.main` holds when read; each shadow run is the next
 * scripted one (a run past the script fails the test), and may move main on while it runs (`during`). The loop stops
 * once the script is used up and it has slept `idleSleeps` times since (it is waiting, not running).
 */
function harness(o: {
    main: RouteStatusUpdate;
    runs: { run: ReturnType<typeof shadowRun>; during?: (w: World) => void }[];
    head?: (w: World) => string;
    load?: (w: World) => number;
    /** Called at each sleep: main moving on while the shadow waits. */
    onSleep?: (w: World) => void;
    /** Stop at the boundary after the last scripted run, not once it has waited a while. */
    stopWhenDone?: boolean;
    options?: Partial<ShadowOptions>;
    saveFails?: boolean;
}) {
    const w: World = { main: o.main, sleeps: 0, events: [], journal: [], running: false };
    let idle = 0;
    let shadowStatus: RouteStatusFile | null = null;
    const fx: ShadowEffects = {
        readMain: () => file(w.main),
        readShadow: () => shadowStatus,
        load: async () => {
            if (w.running) throw new Error('load during a run');
            w.events.push('load');
        },
        save: async name => {
            w.events.push(`save ${name}`);
            if (o.saveFails) throw new Error('engine gone');
        },
        runRoute: async () => {
            const next = o.runs.shift();
            if (!next) throw new Error('an unscripted shadow run');
            w.running = true;
            w.events.push('run');
            next.during?.(w);
            // the leg takes a couple of the loop's polls, so main's moves during it are seen mid-run
            const from = w.sleeps;
            while (w.sleeps < from + 2) await macrotask();
            w.running = false;
            idle = 0;
            shadowStatus = next.run.status;
            w.events.push(`end ${next.run.result?.stop.kind}`);
            return { result: next.run.result };
        },
        journal: line => {
            w.journal.push(line);
            w.events.push(`journal ${line.kind}`);
        },
        head: () => o.head?.(w) ?? 'h1',
        loadavg: () => o.load?.(w) ?? 1,
        sleep: async () => {
            w.sleeps++;
            if (w.sleeps > 500) throw new Error('the loop never settled');
            o.onSleep?.(w);
            if (!w.running) idle++;
            await macrotask();
        },
        now: () => NOW,
        log: msg => w.events.push(`log ${msg}`),
        stopping: () => o.runs.length === 0 && (o.stopWhenDone || idle >= 3),
    };
    const run = () =>
        shadowLoop(
            {
                route: ROUTE,
                objective: 'shadow:r',
                leadLegs: 2,
                leadTicks: 18_000,
                maxLoad: 14,
                pollMs: 1,
                ...o.options,
            },
            fx,
        );
    return { w, run, acts: () => w.events.filter(e => !e.startsWith('log ')) };
}
interface World {
    main: RouteStatusUpdate;
    sleeps: number;
    events: string[];
    journal: JournalLine[];
    running: boolean;
}

describe('shadowLoop', () => {
    test('syncs from main once, then runs leg after leg from its own state up to the lead cap in legs', async () => {
        const h = harness({
            main: update(0, 'running'),
            runs: [
                { run: shadowRun(0, 'shadow-leg', { stopLeg: 'b' }) },
                { run: shadowRun(1, 'shadow-leg', { stopLeg: 'c' }) },
            ],
        });
        await h.run();
        expect(h.acts()).toEqual(['load', 'run', 'end shadow-leg', 'run', 'end shadow-leg']);
        expect(h.w.events).toContain('log waiting: lead cap: 2 legs ahead of main');
    });

    test('the lead cap in game ticks holds the shadow once its legs ahead outlast it', async () => {
        const h = harness({
            main: update(0, 'running'),
            runs: [{ run: shadowRun(0, 'shadow-leg', { stopLeg: 'b', row: { ticks: 900 } }) }],
            options: { leadTicks: 800 },
        });
        await h.run();
        expect(h.acts()).toEqual(['load', 'run', 'end shadow-leg']);
        expect(h.w.events).toContain('log waiting: lead cap: 900 game ticks ahead of main');
    });

    test('a divergence seen mid-run is journaled at once, and the re-sync waits for the boundary', async () => {
        const h = harness({
            main: update(0, 'running'),
            stopWhenDone: true,
            runs: [
                { run: shadowRun(0, 'shadow-leg', { stopLeg: 'b', fingerprint: fp('a', 3) }) },
                {
                    run: shadowRun(1, 'shadow-leg', { stopLeg: 'c' }),
                    // main ends leg a with enough ore; the shadow had not: a material difference
                    during: w => {
                        w.main = update(0, 'done', fp('a', 12));
                    },
                },
                { run: shadowRun(1, 'shadow-leg', { stopLeg: 'c' }) },
            ],
        });
        await h.run();
        expect(h.acts()).toEqual([
            'load',
            'run',
            'end shadow-leg',
            'run',
            'journal shadow-divergence',
            'end shadow-leg',
            'load',
            'run',
            'end shadow-leg',
        ]);
        expect(h.w.journal[0]).toMatchObject({ kind: 'shadow-divergence', objective: 'shadow:r', leg: 'a' });
        expect(h.w.events).toContain('log resync: diverged from main after leg a');
    });

    test('a failing stop is saved as shadow-<route>-<leg>-<stamp> and journaled; a commit landing re-syncs and retries', async () => {
        let found = Infinity;
        const h = harness({
            main: update(0, 'running'),
            runs: [
                {
                    run: shadowRun(1, 'failed', {
                        row: { status: 'failed', stateAgeP95: 60 },
                        reason: 'no ore left',
                    }),
                },
                { run: shadowRun(1, 'shadow-leg', { stopLeg: 'c' }) },
            ],
            // the fix is committed once the finding is in the journal
            head: w => (w.journal.length > 0 && w.sleeps > found ? 'h2' : 'h1'),
            onSleep: w => {
                if (w.journal.length > 0 && found === Infinity) found = w.sleeps + 1;
            },
        });
        await h.run();
        const save = 'shadow-r-b-2026-12-22t10-00-00-000z';
        expect(h.acts()).toEqual([
            'load',
            'run',
            'end failed',
            `save ${save}`,
            'journal shadow-finding',
            'load',
            'run',
            'end shadow-leg',
        ]);
        expect(h.w.journal[0]).toMatchObject({
            kind: 'shadow-finding',
            leg: 'b',
            plan: 'b-plan',
            stop: 'failed',
            reason: 'no ore left',
            runId: 'run-b',
            logFile: '/runs/run-b.ndjson',
            save,
            tickMs: 100,
            stateAgeP95: 60,
            trusted: false,
        });
        expect(h.w.events).toContain('log resync: a commit landed after the finding on leg b');
    });

    test('a save that fails still journals the finding, with why', async () => {
        const h = harness({
            main: update(0, 'running'),
            runs: [{ run: shadowRun(0, 'stuck', { row: { status: 'stuck', stateAgeP95: 0 } }) }],
            saveFails: true,
        });
        await h.run();
        expect(h.w.journal[0]).toMatchObject({ kind: 'shadow-finding', saveError: 'engine gone', trusted: true });
        expect(h.w.journal[0]!.save).toBeUndefined();
    });

    test('a shadow main has caught up with re-syncs from main before it runs on (mandatory)', async () => {
        const h = harness({
            main: update(0, 'running'),
            stopWhenDone: true,
            runs: [
                {
                    run: shadowRun(0, 'shadow-leg', { stopLeg: 'b' }),
                    during: w => {
                        w.main = update(1, 'done');
                    },
                },
                { run: shadowRun(2, 'shadow-leg', { stopLeg: 'd' }) },
            ],
        });
        await h.run();
        expect(h.acts()).toEqual(['load', 'run', 'end shadow-leg', 'load', 'run', 'end shadow-leg']);
        expect(h.w.events).toContain('log resync: shadow at leg b, main at c');
    });

    test('a capTicks stop is no finding: the shadow waits for main to pass the leg, then re-syncs', async () => {
        const h = harness({
            main: update(0, 'running'),
            stopWhenDone: true,
            runs: [{ run: shadowRun(0, 'shadow-cap') }, { run: shadowRun(1, 'shadow-leg', { stopLeg: 'c' }) }],
            // a commit lands at once: no reason to retry a cap
            head: w => `h${w.sleeps}`,
            onSleep: w => {
                if (w.sleeps === 3) w.main = update(0, 'done');
            },
        });
        await h.run();
        expect(h.acts()).toEqual(['load', 'run', 'end shadow-cap', 'load', 'run', 'end shadow-leg']);
        expect(h.w.journal).toEqual([]);
        expect(h.w.events).toContain('log waiting: capped on leg a: waiting for main to pass it');
        expect(h.w.events).toContain('log resync: main passed leg a');
    });

    test('above the load cap no leg starts; below it the shadow starts', async () => {
        const h = harness({
            main: update(0, 'running'),
            stopWhenDone: true,
            runs: [{ run: shadowRun(0, 'shadow-leg', { stopLeg: 'b' }) }],
            load: w => (w.sleeps < 2 ? 15 : 3),
        });
        await h.run();
        expect(h.w.events.slice(0, 2)).toEqual(['log paused: loadavg 15.0 > 14', 'log start: sync from main at leg a']);
        expect(h.acts()).toEqual(['load', 'run', 'end shadow-leg']);
    });

    test('stops once main completes the route', async () => {
        const why = await shadowLoop(
            { route: ROUTE, objective: 'o', leadLegs: 2, leadTicks: 1, maxLoad: 14, pollMs: 1 },
            {
                readMain: () => ({
                    route: 'r',
                    routeEnded: 'complete',
                    routeStatus: 'done',
                    stopLeg: null,
                    reason: '',
                    lastLeg: null,
                    pid: 1,
                    updatedAt: '',
                }),
                readShadow: () => null,
                load: () => Promise.reject(new Error('no load')),
                save: () => Promise.reject(new Error('no save')),
                runRoute: () => Promise.reject(new Error('no run')),
                journal: () => undefined,
                head: () => null,
                loadavg: () => 0,
                sleep: async () => undefined,
                now: () => NOW,
                log: () => undefined,
                stopping: () => false,
            },
        );
        expect(why).toBe('main completed the route');
    });
});

describe('lastResult', () => {
    test('the last RESULT line, or null', () => {
        expect(lastResult('LEG {}\nRESULT {"task":"route:r"}\n')).toEqual({ task: 'route:r' } as RouteResult);
        expect(lastResult('LEG {}\n')).toBeNull();
        expect(lastResult('RESULT {bad')).toBeNull();
    });
});
