import { afterAll, describe, expect, test } from 'bun:test';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import type { Fingerprint } from '../../lib/fingerprint';
import type { JournalLine } from '../../lib/journal';
import type { Leg, RouteLegRow, RouteResult, RouteStatusUpdate, RouteStopKind } from '../../lib/route';
import { type RouteStatusFile, routeStatusPath } from '../../lib/route-status';
import { loadRoute, runsDir } from '../../lib/run-cli';
import type { ShadowRun } from '../../lib/shadow';
import {
    checkAccounts,
    type Killable,
    lastResult,
    parseShadowArgs,
    RESOLVE_RETRY_POLLS,
    readStatus,
    type ShadowEffects,
    type ShadowOptions,
    shadowCommands,
    shadowLoop,
    stopControl,
} from '../../tools/shadow';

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
    /** The files changed since the stop's commit (default none). */
    changed?: (w: World, since: string) => string[] | null;
    /** The first this many loads throw. */
    loadFails?: number;
    /** Called as a load starts. */
    onLoad?: (w: World) => void;
    /** Main's status file, in place of `main` as a live leg's. */
    readMain?: (w: World) => RouteStatusFile | null;
    alive?: (pid: number) => boolean;
    /** Stops the loop at its next check besides the script running out. */
    stop?: (w: World) => boolean;
    /** Effects in place of the scripted world's. */
    fx?: Partial<ShadowEffects>;
}) {
    const w: World = { main: o.main, sleeps: 0, slept: [], events: [], journal: [], running: false };
    let idle = 0;
    let loadFails = o.loadFails ?? 0;
    let shadowStatus: RouteStatusFile | null = null;
    const fx: ShadowEffects = {
        readMain: () => (o.readMain ? o.readMain(w) : file(w.main)),
        readShadow: () => shadowStatus,
        alive: pid => o.alive?.(pid) ?? true,
        load: async path => {
            if (w.running) throw new Error('load during a run');
            o.onLoad?.(w);
            if (loadFails-- > 0) {
                w.events.push('load failed');
                throw new Error('engine gone');
            }
            w.events.push(path ? `load ${path}` : 'load');
        },
        // no save and no state to go on from, unless a test says so: a finding parks the shadow
        beforeSave: () => null,
        check: async () => false,
        lootLines: () => [],
        save: async name => {
            w.events.push(`save ${name}`);
            if (o.saveFails) throw new Error('engine gone');
        },
        runRoute: async startLeg => {
            const next = o.runs.shift();
            if (!next) throw new Error('an unscripted shadow run');
            w.running = true;
            w.events.push(startLeg ? `run from ${startLeg}` : 'run');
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
        changedSince: since => o.changed?.(w, since) ?? [],
        loadavg: () => o.load?.(w) ?? 1,
        sleep: async ms => {
            w.sleeps++;
            w.slept.push(ms);
            if (w.sleeps > 500) throw new Error('the loop never settled');
            o.onSleep?.(w);
            if (!w.running) idle++;
            await macrotask();
        },
        now: () => NOW,
        log: msg => w.events.push(`log ${msg}`),
        // the script has run out once its last leg has ended, not while that leg runs
        stopping: () => !!o.stop?.(w) || (!w.running && o.runs.length === 0 && (o.stopWhenDone || idle >= 3)),
        ...o.fx,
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
    /** The ms of each sleep. */
    slept: number[];
    events: string[];
    journal: JournalLine[];
    running: boolean;
}

/** How many shadow runs have ended. */
const ends = (w: World) => w.events.filter(e => e.startsWith('end')).length;

describe('shadowLoop: past a finding', () => {
    const SAVES: Record<string, string> = { b: '/saves/before-b.sav', c: '/saves/before-c.sav' };
    const shadowSaves: ShadowEffects['beforeSave'] = (who, leg) => (who === 'shadow' ? (SAVES[leg] ?? null) : null);
    const wide = { leadLegs: 9 };

    test('a finding goes on to the next leg from its before-<leg> save, not parked; the finding is journaled once', async () => {
        const h = harness({
            main: update(0, 'running'),
            options: wide,
            stopWhenDone: true,
            fx: { beforeSave: shadowSaves },
            runs: [
                { run: shadowRun(1, 'failed', { row: { status: 'failed' }, reason: 'no ore left' }) },
                { run: shadowRun(2, 'shadow-leg', { stopLeg: 'd' }) },
            ],
        });
        await h.run();
        expect(h.acts()).toEqual([
            'load',
            'run',
            'end failed',
            'save shadow-r-b-2026-12-22t10-00-00-000z',
            'journal shadow-finding',
            'load /saves/before-c.sav',
            'run from c',
            'end shadow-leg',
        ]);
        expect(h.w.events).toContain('log skip-ahead: finding on leg b recorded: leg c from shadow-save');
        expect(h.w.journal).toHaveLength(1);
        expect(h.w.journal[0]).toMatchObject({ kind: 'shadow-finding', leg: 'b', stop: 'failed' });
        expect(h.w.journal[0]!.start).toBeUndefined();
    });

    test("with no save it goes on from its own state when the next leg's requires hold (--check), and says so in later findings", async () => {
        const checked: string[] = [];
        const h = harness({
            main: update(0, 'running'),
            options: wide,
            fx: {
                check: async leg => {
                    checked.push(leg);
                    return leg === 'c';
                },
            },
            runs: [
                { run: shadowRun(1, 'failed', { row: { status: 'failed' } }) },
                { run: shadowRun(2, 'failed', { row: { status: 'failed' }, reason: 'worse' }) },
            ],
        });
        await h.run();
        expect(h.acts()).toEqual([
            'load',
            'run',
            'end failed',
            expect.stringMatching(/^save /),
            'journal shadow-finding',
            'run from c',
            'end failed',
            expect.stringMatching(/^save /),
            'journal shadow-finding',
        ]);
        // the finding on c was found from the shadow's own state, not main's; d has no state, so it parks there
        expect(h.w.journal[1]).toMatchObject({ leg: 'c', start: 'own-state' });
        expect(checked).toEqual(['c', 'd']);
        expect(h.w.events).toContain('log waiting: stopped on leg c: waiting for a fix or for main');
    });

    test('with no save and a next leg whose requires fail it parks as before, and asks once for the finding', async () => {
        let checks = 0;
        const h = harness({
            main: update(0, 'running'),
            options: wide,
            runs: [{ run: shadowRun(1, 'failed', { row: { status: 'failed' } }) }],
            fx: {
                check: async () => {
                    checks++;
                    return false;
                },
            },
        });
        await h.run();
        expect(h.acts()).toEqual([
            'load',
            'run',
            'end failed',
            expect.stringMatching(/^save /),
            'journal shadow-finding',
        ]);
        expect(h.w.events).toContain('log waiting: stopped on leg b: waiting for a fix or for main');
        expect(checks).toBe(1);
    });

    test('a start that could not be found is looked for again after RESOLVE_RETRY_POLLS polls, not cached', async () => {
        let checks = 0;
        const runs = [
            { run: shadowRun(1, 'failed', { row: { status: 'failed' } }) },
            { run: shadowRun(2, 'failed', { row: { status: 'failed' }, reason: 'worse' }) },
        ];
        const h = harness({
            main: update(0, 'running'),
            options: wide,
            runs,
            fx: {
                // the first check fails (a transient error reads as false); later ones hold
                check: async leg => ++checks > 1 && leg === 'c',
                stopping: () => !h.w.running && runs.length === 0,
            },
        });
        await h.run();
        expect(h.acts()).toContain('run from c');
        expect(checks).toBeGreaterThanOrEqual(2);
        // it did not ask on every poll: the retry waited
        expect(h.w.sleeps).toBeGreaterThanOrEqual(RESOLVE_RETRY_POLLS);
    });

    test('a stall carries its digest and the loot lines of its log into the journal line', async () => {
        const run = shadowRun(1, 'cap', { row: { status: 'failed' }, reason: 'reached ticks:100' });
        run.result!.digest = {
            ground: [{ name: 'Yellow bead', count: 1, distance: 0, reachable: true }],
            groundMore: 0,
            packUsed: 1,
            packFree: 27,
            pack: ['Bones'],
        };
        const asked: (string | null)[] = [];
        const h = harness({
            main: update(0, 'running'),
            runs: [{ run }],
            fx: {
                lootLines: logFile => {
                    asked.push(logFile);
                    return ['pickup Yellow bead failed'];
                },
            },
        });
        await h.run();
        expect(asked).toEqual(['/runs/run-b.ndjson']);
        expect(h.w.journal[0]!.digest).toBe(
            'ground in view: Yellow bead d0 reachable; pack 1/28, 27 free: Bones; recent loot/pickup: pickup Yellow bead failed',
        );
        // the lines the conductor's monitor reads are as before
        expect(JSON.stringify(h.w.journal[0])).toMatch(/"kind":"shadow-finding"/);
    });

    test('a fix after the shadow went on re-runs the finding from its own start save, then goes on again', async () => {
        const h = harness({
            main: update(0, 'running'),
            options: wide,
            stopWhenDone: true,
            fx: { beforeSave: shadowSaves },
            // the fix lands once the skipped-ahead leg has ended
            changed: w => (w.events.filter(e => e.startsWith('end')).length >= 2 ? ['conductor/tasks/x.ts'] : []),
            runs: [
                { run: shadowRun(1, 'failed', { row: { status: 'failed' }, reason: 'no ore left' }) },
                { run: shadowRun(2, 'shadow-leg', { stopLeg: 'd' }) },
                { run: shadowRun(1, 'shadow-leg', { stopLeg: 'c' }) },
                { run: shadowRun(2, 'shadow-leg', { stopLeg: 'd' }) },
            ],
        });
        await h.run();
        expect(h.acts()).toEqual([
            'load',
            'run',
            'end failed',
            expect.stringMatching(/^save /),
            'journal shadow-finding',
            'load /saves/before-c.sav',
            'run from c',
            'end shadow-leg',
            'load /saves/before-b.sav',
            'run from b',
            'end shadow-leg',
            'run from c',
            'end shadow-leg',
        ]);
        expect(h.w.events).toContain(
            'log reverify: a code commit landed after the finding on leg b: re-run it from its start state',
        );
        expect(h.w.journal).toHaveLength(1);
    });

    test('a re-verified leg that fails the same way is not filed twice, and the shadow goes on past it again', async () => {
        const h = harness({
            main: update(0, 'running'),
            options: { leadLegs: 3 },
            fx: { beforeSave: shadowSaves },
            // the checkout's commit moves on with each run: a fix is a commit since the finding's head
            head: w => `h${ends(w)}`,
            changed: (w, since) => (since === 'h1' && ends(w) >= 2 ? ['conductor/tasks/x.ts'] : []),
            runs: [
                { run: shadowRun(1, 'failed', { row: { status: 'failed' }, reason: 'no ore left (3)' }) },
                { run: shadowRun(2, 'shadow-leg', { stopLeg: 'd' }) },
                { run: shadowRun(1, 'failed', { row: { status: 'failed' }, reason: 'no ore left (4)' }) },
                { run: shadowRun(2, 'shadow-leg', { stopLeg: 'd' }) },
            ],
        });
        await h.run();
        expect(h.w.journal).toHaveLength(1);
        expect(h.w.events).toContain('log the same finding again on leg b: not filed twice');
        expect(h.acts().filter(e => e === 'run from c')).toHaveLength(2);
    });
});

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

    test('a failing stop is saved as shadow-<route>-<leg>-<stamp> and journaled; a code commit landing re-syncs and retries', async () => {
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
            // a knowledge commit lands first (no retry), then the fix to a task once the finding is in the journal
            changed: w =>
                w.journal.length === 0
                    ? []
                    : w.sleeps > found
                      ? ['learnings/mining.md', 'conductor/tasks/mining.ts']
                      : ['learnings/mining.md'],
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
        expect(h.w.events).toContain('log resync: a code commit landed after the finding on leg b');
        expect(h.w.events).toContain('log waiting: stopped on leg b: waiting for a fix or for main');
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
            // a code commit lands at once: no reason to retry a cap
            changed: () => ['conductor/tasks/mining.ts'],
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
});

/** Main's route end `complete`, written at `updatedAt`. */
const complete = (updatedAt: string): RouteStatusFile => ({
    route: 'r',
    routeEnded: 'complete',
    routeStatus: 'done',
    stopLeg: null,
    reason: '',
    lastLeg: null,
    pid: 1,
    updatedAt,
});

describe('shadowLoop, the driver surviving its world', () => {
    test('a stop asked for during the load starts no leg', async () => {
        let stop = false;
        const h = harness({
            main: update(0, 'running'),
            runs: [{ run: shadowRun(0, 'shadow-leg', { stopLeg: 'b' }) }],
            onLoad: () => {
                stop = true;
            },
            stop: () => stop,
        });
        expect(await h.run()).toBe('told to stop');
        expect(h.acts()).toEqual(['load']);
    });

    test('a failed load is retried at a later boundary, backing off, not the end of the driver', async () => {
        const h = harness({
            main: update(0, 'running'),
            runs: [{ run: shadowRun(0, 'shadow-leg', { stopLeg: 'b' }) }],
            loadFails: 4,
            stopWhenDone: true,
            options: { pollMs: 10 },
        });
        await h.run();
        expect(h.acts()).toEqual([
            'load failed',
            'load failed',
            'load failed',
            'load failed',
            'load',
            'run',
            'end shadow-leg',
        ]);
        // 2, 4, 8, then capped at 8 polls
        expect(h.w.slept.slice(0, 4)).toEqual([20, 40, 80, 80]);
        expect(h.w.events).toContain('log load failed (1 in a row): engine gone; next try in 20 ms');
    });

    test('the same finding again after a retry is not saved or journaled twice', async () => {
        let commits = 0;
        const h = harness({
            main: update(0, 'running'),
            runs: [
                { run: shadowRun(1, 'failed', { row: { status: 'failed' }, reason: 'no ore left after 12 ticks' }) },
                { run: shadowRun(1, 'failed', { row: { status: 'failed' }, reason: 'no ore left after 40 ticks' }) },
            ],
            // one code commit after the first finding, none after the second
            changed: w => (w.journal.length > 0 && commits++ === 0 ? ['conductor/tasks/mining.ts'] : []),
        });
        await h.run();
        expect(h.acts().filter(e => e.startsWith('save') || e.startsWith('journal'))).toEqual([
            'save shadow-r-b-2026-12-22t10-00-00-000z',
            'journal shadow-finding',
        ]);
        expect(h.w.events).toContain('log the same finding again on leg b: not filed twice');
    });

    test("main's leg status whose process is gone is no status: the shadow does not start", async () => {
        const h = harness({ main: update(0, 'running'), runs: [], alive: () => false });
        await h.run();
        expect(h.acts()).toEqual([]);
        expect(h.w.events).toContain(
            'log waiting: main has no status for this route (its status names pid 1, which is gone)',
        );
    });

    test('a complete status left from before the driver started is waited past; one written since stops it', async () => {
        const left = harness({
            main: update(0, 'running'),
            runs: [],
            readMain: () => complete('2026-12-22T09:00:00.000Z'),
        });
        await left.run();
        expect(left.w.events).toContain('log waiting: main has no status for this route');
        const now = harness({
            main: update(0, 'running'),
            runs: [],
            readMain: () => complete('2026-12-22T10:00:01.000Z'),
        });
        expect(await now.run()).toBe('main completed the route');
    });
});

describe('lastResult', () => {
    test('the last RESULT line, or null', () => {
        expect(lastResult('LEG {}\nRESULT {"task":"route:r"}\n')).toEqual({ task: 'route:r' } as RouteResult);
        expect(lastResult('LEG {}\n')).toBeNull();
        expect(lastResult('RESULT {bad')).toBeNull();
    });
});

describe('parseShadowArgs', () => {
    const base = ['m1', 's1', '--route', 'r', '--journal', '/j/journal.jsonl'];

    test('instance 5 by default; another isolated one only with --allow-instance, never the shared stack', () => {
        expect(parseShadowArgs(base).instance).toBe(5);
        expect(() => parseShadowArgs([...base, '--instance', '2'])).toThrow(/--allow-instance/);
        expect(parseShadowArgs([...base, '--instance', '2', '--allow-instance']).instance).toBe(2);
        expect(() => parseShadowArgs([...base, '--instance', '0', '--allow-instance'])).toThrow(/1..5/);
    });

    test("the findings journal is required, absolute, and not the shadow's run journal", () => {
        expect(() => parseShadowArgs(['m1', 's1', '--route', 'r'])).toThrow(/--journal/);
        expect(() => parseShadowArgs([...base, '--run-journal', '/j/journal.jsonl'])).toThrow(/must not be/);
        expect(() => parseShadowArgs(['m1', 'm1', '--route', 'r', '--journal', '/j/x.jsonl'])).toThrow(
            /another account/,
        );
    });
});

const cmds = (routeFile = '/r.ts') =>
    shadowCommands({
        main: 'conductor5',
        shadow: 'conductor5s',
        instance: 5,
        routeFile,
        objective: 'o',
        runJournal: '/j/run.jsonl',
    });
const envs =
    (e: Record<string, Record<string, string>>) =>
    (bot: string): Record<string, string> | null =>
        e[bot] ?? null;
const child = () => {
    const kills: unknown[] = [];
    const c: Killable = { kill: sig => kills.push(sig) };
    return { c, kills };
};

describe('the tools for a leg started out of order', () => {
    test('a before-<leg> save loads from its path onto the shadow instance; a leg runs --from, and is checked --from, on the shadow', () => {
        expect(cmds().loadFrom('/runs/s/before-c.sav')).toEqual([
            'bun',
            'conductor/tools/load.ts',
            'conductor5s',
            '/runs/s/before-c.sav',
            '--instance',
            '5',
            '--client',
        ]);
        expect(cmds().routeFrom('c')).toEqual([...cmds().route.slice(0, 5), '--from', 'c', ...cmds().route.slice(5)]);
        expect(cmds().check('c')).toEqual([
            'bun',
            'conductor/run-task.ts',
            'conductor5s',
            '--route',
            '/r.ts',
            '--from',
            'c',
            '--check',
        ]);
    });
});

describe('the shadow of a main on any instance', () => {
    test("the load reads main by name (its own bot.env says where it plays) and moves only the shadow, to the shadow's instance", () => {
        expect(cmds().load).toEqual([
            'bun',
            'conductor/tools/load.ts',
            'conductor5s',
            'bot:conductor5',
            '--instance',
            '5',
            '--client',
        ]);
    });

    // a scratch bot's runs dir in this checkout, as a conductor's draft route lives under conductor/runs/<bot>/routes/
    const scratch = runsDir(`shadow-test-${process.pid}`);
    afterAll(() => rmSync(scratch, { recursive: true, force: true }));

    test("a draft route outside conductor/routes/, by relative or absolute path, reaches the shadow's run-task absolute", async () => {
        const draft = join(scratch, 'routes', 'draft.ts');
        mkdirSync(dirname(draft), { recursive: true });
        copyFileSync(join(REPO_ROOT, 'conductor/test/fixtures/routes/shadow-smoke.ts'), draft);
        const relative = draft.slice(REPO_ROOT.length + 1);
        for (const given of [relative, draft]) {
            const { def, path } = await loadRoute(given, REPO_ROOT);
            expect(def.name).toBe('shadow-smoke');
            expect(path).toBe(draft);
            const route = cmds(path).route;
            expect(route[route.indexOf('--route') + 1]).toBe(draft);
        }
    });

    test("main's status is read from this checkout's conductor/runs/<main>/route-status.json", () => {
        const bot = `shadow-test-${process.pid}`;
        expect(routeStatusPath(bot)).toBe(join(REPO_ROOT, 'conductor/runs', bot, 'route-status.json'));
        expect(readStatus(bot)).toBeNull();
        mkdirSync(scratch, { recursive: true });
        writeFileSync(routeStatusPath(bot), JSON.stringify(file(update(1, 'running'))));
        expect(readStatus(bot)).toEqual(file(update(1, 'running')));
    });
});

describe('checkAccounts', () => {
    const o = { main: 'm1', shadow: 's1', instance: 5 };

    test('a main on the shared stack or another instance, and a worker shadow or none yet, pass', () => {
        expect(() => checkAccounts(o, envs({ m1: { SERVER: 'localhost' }, s1: { WORKER: 'true' } }))).not.toThrow();
        expect(() => checkAccounts(o, envs({ m1: { SERVER: 'localhost:18888' } }))).not.toThrow();
    });

    test("main on the shadow's instance is refused", () => {
        expect(() => checkAccounts(o, envs({ m1: { SERVER: 'localhost:58888' } }))).toThrow(
            "m1 plays on instance 5 (SERVER=localhost:58888), the shadow's",
        );
    });

    test('a main with no bot.env here, or a shadow that is not a worker, is refused', () => {
        expect(() => checkAccounts(o, envs({}))).toThrow('no bots/m1/bot.env in this checkout');
        expect(() => checkAccounts(o, envs({ m1: { SERVER: 'localhost' }, s1: { SERVER: 'localhost' } }))).toThrow(
            's1 is not a worker account',
        );
    });
});

describe('stopControl', () => {
    test('a stop kills the tools tracked then, and one tracked after it (a spawn that raced the signal) at once', () => {
        const ctl = stopControl();
        const running = child();
        const done = child();
        ctl.track(running.c);
        ctl.track(done.c)();
        expect(ctl.stopping()).toBe(false);
        ctl.stop();
        expect(ctl.stopping()).toBe(true);
        expect(running.kills).toEqual(['SIGTERM']);
        expect(done.kills).toEqual([]);
        const late = child();
        ctl.track(late.c);
        expect(late.kills).toEqual(['SIGTERM']);
    });

    test('a sleep ends on a stop or its own signal, not only its time', async () => {
        const ctl = stopControl();
        const poll = new AbortController();
        const polled = ctl.sleep(60_000, poll.signal);
        poll.abort();
        await polled;
        const sleeping = ctl.sleep(60_000);
        ctl.stop();
        await sleeping;
        // a sleep begun after the stop does not wait
        await ctl.sleep(60_000);
    });

    test('a stop during a load backoff ends the driver without waiting the backoff out', async () => {
        const ctl = stopControl();
        const h = harness({
            main: update(0, 'running'),
            runs: [{ run: shadowRun(0, 'shadow-leg', { stopLeg: 'b' }) }],
            loadFails: 1,
            // the first backoff is two polls: two minutes
            options: { pollMs: 60_000 },
            onLoad: () => setTimeout(() => ctl.stop(), 5),
            fx: { sleep: ctl.sleep, stopping: ctl.stopping },
        });
        const t0 = Date.now();
        expect(await h.run()).toBe('told to stop');
        expect(Date.now() - t0).toBeLessThan(5_000);
        expect(h.acts()).toEqual(['load failed']);
    });

    test("a stop while a leg runs waits for the leg's end without polling main meanwhile", async () => {
        const ctl = stopControl();
        let reads = 0;
        const h = harness({
            main: update(0, 'running'),
            runs: [],
            fx: {
                sleep: ctl.sleep,
                stopping: ctl.stopping,
                readMain: () => {
                    reads++;
                    return file(update(0, 'running'));
                },
                runRoute: async () => {
                    ctl.stop();
                    // run-task printing its RESULT after the SIGTERM
                    await new Promise(r => setTimeout(r, 50));
                    return { result: shadowRun(0, 'killed').result };
                },
            },
        });
        expect(await h.run()).toBe('told to stop');
        // one look before the leg, one after it
        expect(reads).toBe(2);
    });

    test('a leg a stop killed before its RESULT is no finding: nothing saved or journaled', async () => {
        const ctl = stopControl();
        const h = harness({
            main: update(0, 'running'),
            runs: [],
            fx: {
                sleep: ctl.sleep,
                stopping: ctl.stopping,
                runRoute: async () => {
                    ctl.stop();
                    return { result: null, error: 'run-task exited 143 with no RESULT' };
                },
            },
        });
        expect(await h.run()).toBe('told to stop');
        expect(h.acts()).toEqual(['load']);
        expect(h.w.journal).toEqual([]);
    });
});
