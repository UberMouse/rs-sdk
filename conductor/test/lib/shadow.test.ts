import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Fingerprint } from '../../lib/fingerprint';
import type { RouteLegRow, RouteResult, RouteStatusUpdate, RouteStopKind } from '../../lib/route';
import type { RouteStatusFile } from '../../lib/route-status';
import {
    applyRun,
    compareBoundaries,
    currentMain,
    decide,
    dropReached,
    startedAt,
    type StartState,
    findingKey,
    findingLine,
    fixLanded,
    SHADOW_TICK_MS,
    initialShadowState,
    loadPaused,
    type MainPosition,
    mainPosition,
    p95,
    recordMain,
    sampleStateAge,
    type ShadowState,
    shadowSaveName,
    synced,
    trusted,
} from '../../lib/shadow';

const LEGS = ['a', 'b', 'c', 'd'];

/** A boundary fingerprint after `leg` holding `ore` of an item a later leg needs 10 of. */
const fp = (leg: string, ore: number): Fingerprint => ({
    afterLeg: leg,
    levels: {},
    items: { Ore: { need: 10, held: ore, worn: 0, bank: null } },
    requires: {},
    pos: { x: 0, z: 0, floor: 0 },
});

const update = (leg: number, status: RouteStatusUpdate['status'], o: Partial<RouteStatusUpdate> = {}) =>
    ({
        route: 'r',
        leg,
        legName: LEGS[leg]!,
        status,
        startTick: 1000,
        updatedAtTick: 1000,
        pid: 1,
        updatedAt: '',
        ...o,
    }) as RouteStatusFile;

const ended = (kind: RouteStopKind, stopLeg: string | null, lastLeg: RouteStatusUpdate | null = null) =>
    ({
        route: 'r',
        routeEnded: kind,
        routeStatus: 'failed',
        stopLeg,
        reason: '',
        lastLeg,
        pid: 1,
        updatedAt: '',
    }) as RouteStatusFile;

const main = (leg: number, inLegTicks = 0): MainPosition => ({ leg, inLegTicks, ended: null });
const at = (o: Partial<ShadowState>): ShadowState => ({ ...initialShadowState(), synced: true, ...o });
const DECIDE = { legs: LEGS };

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

const result = (kind: RouteStopKind, leg: string | null, legs: RouteLegRow[], reason = 'r'): RouteResult => ({
    task: 'route:r',
    status: kind === 'shadow-leg' || kind === 'complete' ? 'done' : 'failed',
    bot: 'shadow1',
    tickMs: 100,
    stop: { kind, leg, reason, resume: 'rerun the same command' },
    legs,
    ticks: 0,
    idleTicksBetweenLegs: 0,
    watchdog: [],
});

describe('load pause', () => {
    test('pauses only above the cap, 14 by default', () => {
        expect(loadPaused(14)).toBe(false);
        expect(loadPaused(14.1)).toBe(true);
        expect(loadPaused(9, 8)).toBe(true);
    });
});

describe('state age', () => {
    test('p95 is the nearest rank', () => {
        expect(p95([])).toBeUndefined();
        expect(p95([5])).toBe(5);
        expect(p95(Array.from({ length: 20 }, (_, i) => i + 1))).toBe(19);
    });

    test('sampleStateAge samples once a tick how far past a tick the state is, and stops its timer', () => {
        const ages = [50, 150, 250, 400];
        let tick: (() => void) | null = null;
        let interval = 0;
        let cleared = false;
        const s = sampleStateAge({ getStateAge: () => ages.shift() ?? 0 }, () => 200, {
            setInterval: (fn, ms) => {
                tick = fn;
                interval = ms;
                return 1;
            },
            clearInterval: () => {
                cleared = true;
            },
        });
        for (let i = 0; i < 4; i++) tick!();
        expect(interval).toBe(200);
        expect(s.stop()).toBe(200); // samples 0, 0, 50, 200
        expect(cleared).toBe(true);
    });

    test('a run over before the first sample reads 0, with the timer stopped', () => {
        let cleared = false;
        const s = sampleStateAge({ getStateAge: () => 999 }, () => undefined, {
            setInterval: () => 1,
            clearInterval: () => {
                cleared = true;
            },
        });
        expect(s.stop()).toBe(0);
        expect(cleared).toBe(true);
    });

    test("the fallback tick is shadow.sh's default instance tick", () => {
        const sh = readFileSync(join(import.meta.dir, '../../local/shadow.sh'), 'utf8');
        expect(sh).toContain(`TICK=\${SHADOW_TICK_MS:-${SHADOW_TICK_MS}}`);
    });

    test('trusted only when the p95 is under half the measured tick; a stop no leg ran for is trusted', () => {
        expect(trusted(49, 100)).toBe(true);
        expect(trusted(50, 100)).toBe(false);
        expect(trusted(undefined, 100)).toBe(false);
        expect(trusted(10, undefined)).toBe(false);
        expect(trusted(undefined, undefined, false)).toBe(true);
    });
});

describe('shadowSaveName', () => {
    test('shadow-<route>-<leg>-<stamp> in the save name charset', () => {
        expect(shadowSaveName('conductor4-finish', 'prayer 99', '2026-12-22T10-00-00-000Z')).toBe(
            'shadow-conductor4-finish-prayer-99-2026-12-22t10-00-00-000z',
        );
    });
});

describe('mainPosition', () => {
    test('a running leg is where main is, with its ticks so far; a done leg moves it to the next', () => {
        expect(mainPosition(update(1, 'running', { updatedAtTick: 1300 }), 'r', LEGS)).toEqual({
            leg: 1,
            inLegTicks: 300,
            ended: null,
        });
        expect(mainPosition(update(1, 'done'), 'r', LEGS)?.leg).toBe(2);
        expect(mainPosition(update(1, 'failed'), 'r', LEGS)?.leg).toBe(1);
        // a prep of leg 1 done: the leg itself is still to run
        expect(mainPosition(update(1, 'done', { legName: 'b/buy' }), 'r', LEGS)?.leg).toBe(1);
    });

    test('an ended route: complete is past the last leg, else its stop leg', () => {
        expect(mainPosition(ended('complete', null), 'r', LEGS)).toEqual({ leg: 4, inLegTicks: 0, ended: 'complete' });
        expect(mainPosition(ended('failed', 'c'), 'r', LEGS)).toEqual({ leg: 2, inLegTicks: 0, ended: 'failed' });
    });

    test('no file, or another route, is no position', () => {
        expect(mainPosition(null, 'r', LEGS)).toBeNull();
        expect(mainPosition({ ...update(0, 'running'), route: 'other' }, 'r', LEGS)).toBeNull();
    });
});

describe('decide', () => {
    test('waits for main to have a status, starts with a sync, stops once main completes', () => {
        expect(decide(initialShadowState(), null, DECIDE).kind).toBe('wait');
        expect(decide(initialShadowState(), main(0), DECIDE).kind).toBe('start');
        expect(decide(at({ next: 3 }), { leg: 4, inLegTicks: 0, ended: 'complete' }, DECIDE).kind).toBe('stop');
    });

    test('a shadow level with or behind main re-syncs (mandatory)', () => {
        expect(decide(at({ next: 1 }), main(1), DECIDE)).toMatchObject({ kind: 'resync' });
        expect(decide(at({ next: 1 }), main(2), DECIDE)).toMatchObject({ kind: 'resync' });
        expect(decide(at({ next: 2 }), main(1), DECIDE)).toMatchObject({ kind: 'continue' });
    });

    test('the lead cap in legs: N legs ahead waits', () => {
        expect(decide(at({ next: 3 }), main(1), DECIDE)).toMatchObject({
            kind: 'wait',
            reason: expect.stringMatching(/2 legs ahead/),
        });
        expect(decide(at({ next: 3 }), main(1), { ...DECIDE, leadLegs: 3 }).kind).toBe('continue');
    });

    test('the lead cap in game ticks: the shadow ticks of the legs between, less main ticks into its leg', () => {
        const s = at({ next: 2, legTicks: { 1: 20_000 } });
        expect(decide(s, main(1, 1000), DECIDE)).toMatchObject({
            kind: 'wait',
            reason: expect.stringMatching(/19000 game ticks/),
        });
        expect(decide(s, main(1, 3000), DECIDE).kind).toBe('continue');
        expect(decide(s, main(1, 1000), { ...DECIDE, leadTicks: 20_000 }).kind).toBe('continue');
    });

    test('a divergence re-syncs at the next boundary', () => {
        expect(decide(at({ next: 2, resyncDue: 'diverged' }), main(1), DECIDE)).toMatchObject({
            kind: 'resync',
            reason: 'diverged',
        });
    });

    test('a finding waits until a commit lands, main reaches the leg, or main passes it', () => {
        const s = at({ next: 2, stopped: { leg: 2, kind: 'finding', mainAt: 1, head: 'h1' } });
        expect(decide(s, main(1), DECIDE).kind).toBe('wait');
        expect(decide(s, main(1), { ...DECIDE, fixLanded: true })).toMatchObject({
            kind: 'resync',
            reason: expect.stringMatching(/commit/),
        });
        expect(decide(s, main(2), DECIDE)).toMatchObject({
            kind: 'resync',
            reason: expect.stringMatching(/main reached/),
        });
        expect(decide(s, main(3), DECIDE)).toMatchObject({
            kind: 'resync',
            reason: expect.stringMatching(/main passed/),
        });
        // main was on the leg when it stopped: only a commit or main passing it
        const there = at({ stopped: { leg: 2, kind: 'finding', mainAt: 2, head: 'h1' } });
        expect(decide(there, main(2), DECIDE).kind).toBe('wait');
    });

    test('a capTicks stop waits for main to pass the leg, a commit or not', () => {
        const s = at({ stopped: { leg: 2, kind: 'cap', mainAt: 1, head: 'h1' } });
        expect(decide(s, main(2), { ...DECIDE, fixLanded: true }).kind).toBe('wait');
        expect(decide(s, main(3), DECIDE).kind).toBe('resync');
    });

    test('a shadow at the route end waits (a divergence can still send it back)', () => {
        expect(decide(at({ next: 4, done: true }), main(3), { ...DECIDE, leadLegs: 9 }).kind).toBe('wait');
    });
});

describe('boundaries', () => {
    test('a divergent boundary is reported once and sets resyncDue; a matching one does not', () => {
        let s = at({ shadowFingerprints: { 0: fp('a', 3), 1: fp('b', 10) } });
        s = recordMain(s, update(0, 'done', { fingerprint: fp('a', 12) }), LEGS);
        s = recordMain(s, update(1, 'done', { fingerprint: fp('b', 10) }), LEGS);
        const c = compareBoundaries(s, LEGS);
        expect(c.divergences).toEqual([{ leg: 0, diffs: [expect.stringContaining('item Ore')] }]);
        expect(c.state.resyncDue).toMatch(/after leg a/);
        expect(compareBoundaries(c.state, LEGS).divergences).toEqual([]);
    });

    test('a boundary whose leg was renamed between the runs (the route changed) diverges', () => {
        const s = recordMain(
            at({ shadowFingerprints: { 0: fp('a0', 12) } }),
            update(0, 'done', { fingerprint: fp('a', 12) }),
            LEGS,
        );
        expect(compareBoundaries(s, LEGS).divergences[0]!.diffs[0]).toMatch(/route changed/);
    });

    test('a main leg that ended done with its until unmet is no boundary', () => {
        const end = ended('leg-incomplete', 'a', update(0, 'done', { fingerprint: fp('a', 1) }) as RouteStatusUpdate);
        expect(recordMain(at({}), end, LEGS).mainFingerprints).toEqual({});
    });

    test('a sync drops the shadow evidence since the last one and starts at main', () => {
        const s = synced(at({ next: 3, shadowFingerprints: { 1: fp('b', 1) }, resyncDue: 'x', done: true }), main(1));
        expect(s).toMatchObject({ next: 1, shadowFingerprints: {}, resyncDue: null, done: false, stopped: null });
    });
});

describe('applyRun', () => {
    const o = { legs: LEGS, mainAt: 0, head: 'h1' };

    test('a one-leg run moves next to its stop leg and keeps the leg ticks and its boundary fingerprint', () => {
        const status = ended('shadow-leg', 'c', update(1, 'done', { fingerprint: fp('b', 10) }) as RouteStatusUpdate);
        const r = applyRun(
            at({ next: 1 }),
            { result: result('shadow-leg', 'c', [row('b', { ticks: 700 }), row('b/buy', { ticks: 30 })]), status },
            o,
        );
        expect(r.finding).toBe(false);
        expect(r.state).toMatchObject({ next: 2, legTicks: { 1: 730 }, shadowFingerprints: { 1: fp('b', 10) } });
    });

    test('complete marks the shadow done; a capTicks stop stops it, no finding', () => {
        expect(
            applyRun(at({ next: 3 }), { result: result('complete', null, []), status: null }, o).state,
        ).toMatchObject({ next: 4, done: true });
        const cap = applyRun(at({ next: 2 }), { result: result('shadow-cap', 'c', [row('c')]), status: null }, o);
        expect(cap).toMatchObject({ finding: false, state: { stopped: { leg: 2, kind: 'cap' } } });
    });

    test('a failing stop is a finding that stops the shadow on its leg; no RESULT is one on the leg it was to run', () => {
        const f = applyRun(at({ next: 2 }), { result: result('failed', 'c', [row('c')]), status: null }, o);
        expect(f).toMatchObject({
            finding: true,
            state: { stopped: { leg: 2, kind: 'finding', mainAt: 0, head: 'h1' } },
        });
        const infra = applyRun(at({ next: 1 }), { result: null, status: null, error: 'exited 1' }, o);
        expect(infra).toMatchObject({ finding: true, state: { stopped: { leg: 1, kind: 'finding' } } });
    });

    test('a stop on a leg the route does not have is a finding at the leg it was to run', () => {
        const r = applyRun(at({ next: 1 }), { result: result('shadow-leg', 'renamed', [row('b')]), status: null }, o);
        expect(r).toMatchObject({ finding: true, state: { stopped: { leg: 1, kind: 'finding' } } });
    });

    test('a kill leaves the shadow to re-sync', () => {
        expect(applyRun(at({ next: 1 }), { result: result('killed', 'b', []), status: null }, o).state.synced).toBe(
            false,
        );
    });
});

/** A route that failed on leg c, its row's state lag p95 `p`. */
const failed = (p: number | undefined) =>
    result(
        'failed',
        'c',
        [row('b'), row('c', { status: 'failed', ...(p !== undefined && { stateAgeP95: p }) })],
        'no ore',
    );

describe('findingLine', () => {
    test('carries the leg, plan, stop, run, save name, measured tick and trusted', () => {
        const line = findingLine(
            { result: failed(20), status: null },
            { objective: 'shadow:r', leg: 'c', save: 'shadow-r-c-2026', now: new Date('2026-12-22T00:00:00Z') },
        );
        expect(line).toEqual({
            at: '2026-12-22T00:00:00Z',
            kind: 'shadow-finding',
            objective: 'shadow:r',
            task: 'route:r',
            verdict: 'failed: no ore',
            leg: 'c',
            plan: 'c-plan',
            stop: 'failed',
            reason: 'no ore',
            runId: 'run-c',
            logFile: '/runs/run-c.ndjson',
            save: 'shadow-r-c-2026',
            tickMs: 100,
            stateAgeP95: 20,
            trusted: true,
        });
    });

    test('untrusted at a p95 of half the tick or more, or with no sample', () => {
        const o = { objective: 'o', leg: 'c', save: null };
        expect(findingLine({ result: failed(50), status: null }, o).trusted).toBe(false);
        expect(findingLine({ result: failed(49), status: null }, o).trusted).toBe(true);
        expect(findingLine({ result: failed(undefined), status: null }, o).trusted).toBe(false);
        expect(findingLine({ result: null, status: null, error: 'exited 1' }, o)).toMatchObject({
            stop: 'infra',
            reason: 'exited 1',
            trusted: false,
        });
    });
});

describe('fix detection and repeats', () => {
    test('only a commit touching conductor/ or .claude/ can be a fix', () => {
        expect(fixLanded(['learnings/mining.md', 'wiki/skills/mining.md'])).toBe(false);
        expect(fixLanded(['learnings/mining.md', 'conductor/tasks/mining.ts'])).toBe(true);
        expect(fixLanded(['.claude/agents/task-author.md'])).toBe(true);
        expect(fixLanded([])).toBe(false);
        expect(fixLanded(null)).toBe(false);
    });

    test('findings are the same by leg, stop kind and reason with numbers collapsed', () => {
        const a = { result: result('failed', 'c', [], 'no ore after 12 ticks'), status: null };
        const b = { result: result('failed', 'c', [], 'no ore after 40 ticks'), status: null };
        const c = { result: result('stuck', 'c', [], 'no ore after 40 ticks'), status: null };
        expect(findingKey(a, 'c')).toBe(findingKey(b, 'c'));
        expect(findingKey(a, 'c')).not.toBe(findingKey(c, 'c'));
        expect(findingKey(a, 'c')).not.toBe(findingKey(a, 'd'));
    });
});

/** Main's route end `complete`, written at `updatedAt`. */
const done = (updatedAt: string) => ({ ...ended('complete', null), updatedAt });

describe('currentMain', () => {
    const START = Date.parse('2026-12-22T10:00:00Z');
    const live = { alive: () => true, startedAt: START };
    const dead = { alive: () => false, startedAt: START };

    test("a leg in progress is main's position only while its process lives", () => {
        expect(currentMain(update(1, 'running'), live)).not.toBeNull();
        expect(currentMain(update(1, 'running'), dead)).toBeNull();
    });

    test('a route end stays with its process gone; a complete from before the driver started is a leftover', () => {
        expect(currentMain(ended('failed', 'c'), dead)).not.toBeNull();
        expect(currentMain(done('2026-12-22T10:00:05Z'), dead)).not.toBeNull();
        expect(currentMain(done('2026-12-22T09:00:00Z'), dead)).toBeNull();
        expect(currentMain(done(''), dead)).toBeNull();
        expect(currentMain(null, live)).toBeNull();
    });
});

const found = (leg: number, extra: Partial<ShadowState> = {}) =>
    at({
        next: leg,
        stopped: { leg, kind: 'finding', mainAt: 0, head: 'h1' },
        open: [{ leg, mainAt: 0, head: 'h1' }],
        ...extra,
    });

describe('decide: going on past a finding', () => {
    const SAVE: StartState = { kind: 'save', path: '/runs/s/before-c.sav', source: 'shadow' };
    const WIDE = { ...DECIDE, leadLegs: 9 };
    test('a finding with a start state for the next leg skips ahead instead of parking', () => {
        expect(decide(found(1), main(0), { ...WIDE, skipStart: SAVE })).toEqual({
            kind: 'skip-ahead',
            leg: 2,
            start: SAVE,
            reason: 'finding on leg b recorded: leg c from shadow-save',
        });
        expect(decide(found(1), main(0), { ...WIDE, skipStart: { kind: 'own' } })).toMatchObject({
            kind: 'skip-ahead',
            reason: expect.stringMatching(/from own-state/),
        });
    });

    test('with no usable state it parks as before, and a finding on the last leg has nothing to skip to', () => {
        expect(decide(found(1), main(0), { ...WIDE, skipStart: null })).toMatchObject({
            kind: 'wait',
            reason: 'stopped on leg b: waiting for a fix or for main',
        });
        expect(decide(found(3), main(0), { ...WIDE, skipStart: SAVE }).kind).toBe('wait');
    });

    test('the lead cap bounds the skip: not further ahead of main than a continue would go', () => {
        expect(decide(found(2), main(1), { ...DECIDE, skipStart: SAVE })).toMatchObject({
            kind: 'wait',
            reason: expect.stringMatching(/lead cap: leg d would be 2 legs ahead/),
        });
        expect(decide(found(2), main(1), { ...DECIDE, skipStart: SAVE, leadLegs: 3 }).kind).toBe('skip-ahead');
    });

    test('main reaching or passing the failing leg still resyncs, ahead of any skip', () => {
        expect(decide(found(1), main(1), { ...WIDE, skipStart: SAVE })).toMatchObject({
            kind: 'resync',
            reason: expect.stringMatching(/main reached/),
        });
        expect(decide(found(1), main(2), { ...WIDE, skipStart: SAVE })).toMatchObject({
            kind: 'resync',
            reason: expect.stringMatching(/main passed/),
        });
    });

    test('a capTicks stop does not skip ahead: it waits for main to pass the leg', () => {
        const cap = at({ stopped: { leg: 1, kind: 'cap', mainAt: 0, head: 'h1' } });
        expect(decide(cap, main(0), { ...WIDE, skipStart: SAVE }).kind).toBe('wait');
    });
});

describe('decide: re-verifying after a fix', () => {
    const SAVE: StartState = { kind: 'save', path: '/runs/s/before-b.sav', source: 'shadow' };

    test('a fix after a parked finding re-runs the leg from its own start save', () => {
        const s = at({ next: 1, stopped: { leg: 1, kind: 'finding', mainAt: 0, head: 'h1' } });
        expect(decide(s, main(0), { ...DECIDE, fixLanded: true, fixedOpen: [{ leg: 1, start: SAVE }] })).toMatchObject({
            kind: 'reverify',
            leg: 1,
            start: SAVE,
        });
        // no save of that leg's start: the old way, a resync from main
        expect(decide(s, main(0), { ...DECIDE, fixLanded: true })).toMatchObject({
            kind: 'resync',
            reason: expect.stringMatching(/commit/),
        });
    });

    test('a fix to a finding the shadow went past re-runs that leg, ahead of going on', () => {
        const s = at({ next: 3, open: [{ leg: 1, mainAt: 0, head: 'h1' }] });
        expect(decide(s, main(0), { ...DECIDE, leadLegs: 9, fixedOpen: [{ leg: 1, start: SAVE }] })).toMatchObject({
            kind: 'reverify',
            leg: 1,
        });
        // without a fix it carries on from its own state
        expect(decide(s, main(0), { ...DECIDE, leadLegs: 9 }).kind).toBe('continue');
    });

    test('the earliest fixed leg goes first; one main has reached is left to main; a shadow level with main resyncs first', () => {
        const s = at({ next: 3 });
        const fixedOpen = [
            { leg: 2, start: SAVE },
            { leg: 1, start: SAVE },
        ];
        expect(decide(s, main(0), { ...DECIDE, leadLegs: 9, fixedOpen })).toMatchObject({ kind: 'reverify', leg: 1 });
        expect(decide(s, main(1), { ...DECIDE, leadLegs: 9, fixedOpen })).toMatchObject({ kind: 'reverify', leg: 2 });
        expect(decide(s, main(2), { ...DECIDE, leadLegs: 9, fixedOpen })).toMatchObject({ kind: 'continue' });
        expect(decide(at({ next: 1 }), main(1), { ...DECIDE, fixedOpen })).toMatchObject({ kind: 'resync' });
    });
});

describe('open findings through applyRun, startedAt and dropReached', () => {
    const o = { legs: LEGS, mainAt: 0, head: 'h1' };

    test('a finding is recorded open; a repeat on the same leg replaces its record (the new head)', () => {
        const first = applyRun(at({ next: 1 }), { result: result('failed', 'b', [row('b')]), status: null }, o);
        expect(first.state.open).toEqual([{ leg: 1, mainAt: 0, head: 'h1' }]);
        const again = applyRun(
            first.state,
            { result: result('failed', 'b', [row('b')]), status: null },
            { ...o, head: 'h2' },
        );
        expect(again.state.open).toEqual([{ leg: 1, mainAt: 0, head: 'h2' }]);
    });

    test('a cap is not a finding to go past; a leg that passes again closes its record', () => {
        const cap = applyRun(at({ next: 1 }), { result: result('shadow-cap', 'b', [row('b')]), status: null }, o);
        expect(cap.state.open).toEqual([]);
        const open = at({
            next: 1,
            open: [
                { leg: 1, mainAt: 0, head: 'h1' },
                { leg: 2, mainAt: 0, head: 'h1' },
            ],
        });
        const passed = applyRun(open, { result: result('shadow-leg', 'c', [row('b')]), status: null }, o);
        expect(passed.state.open).toEqual([{ leg: 2, mainAt: 0, head: 'h1' }]);
        // a leg whose row is done but whose until was unmet (leg-incomplete) is still failing
        const incomplete = applyRun(open, { result: result('leg-incomplete', 'b', [row('b')]), status: null }, o);
        expect(incomplete.state.open.map(f => f.leg).sort()).toEqual([1, 2]);
    });

    test('startedAt un-parks the shadow at the leg, marks its state derived and drops later fingerprints', () => {
        const s = at({
            next: 1,
            stopped: { leg: 1, kind: 'finding', mainAt: 0, head: 'h1' },
            shadowFingerprints: { 0: fp('a', 1), 2: fp('c', 1) },
            done: true,
        });
        const r = startedAt(s, 2, { kind: 'own' });
        expect(r).toMatchObject({ stopped: null, next: 2, derived: true, done: false, startedFrom: 'own-state' });
        expect(Object.keys(r.shadowFingerprints)).toEqual(['0']);
        expect(startedAt(s, 2, { kind: 'save', path: 'p', source: 'main' }).startedFrom).toBe('main-save');
        // a sync from main is main's state again
        expect(synced(r, main(0))).toMatchObject({ derived: false, open: [], startedFrom: 'main-sync' });
    });

    test("a derived state compares no boundary with main (it is not main's account)", () => {
        const s = at({ derived: true, shadowFingerprints: { 0: fp('a', 3) }, mainFingerprints: { 0: fp('a', 12) } });
        const c = compareBoundaries(s, LEGS);
        expect(c.divergences).toEqual([]);
        expect(c.state.resyncDue).toBeNull();
        expect(c.state.compared).toEqual([]);
    });

    test('main reaching or passing a leg drops its open finding, except the one the shadow is parked on', () => {
        const open = [1, 2, 3].map(leg => ({ leg, mainAt: 0, head: 'h1' }));
        expect(dropReached(at({ open }), main(2)).open.map(f => f.leg)).toEqual([3]);
        const parked = at({ open, stopped: { leg: 2, kind: 'finding', mainAt: 0, head: 'h1' } });
        expect(dropReached(parked, main(2)).open.map(f => f.leg)).toEqual([2, 3]);
        expect(dropReached(at({ open }), null).open).toHaveLength(3);
    });
});

const stalled = (kind: RouteStopKind) => ({
    ...result(kind, 'c', [row('b'), row('c', { status: 'done' })], 'no progress'),
    digest: {
        ground: [{ name: 'Yellow bead', count: 1, distance: 0, reachable: true }],
        groundMore: 0,
        packUsed: 27,
        packFree: 1,
        pack: ['Logs'],
    },
});

describe('findingLine: the stall digest and the start', () => {
    test('a stall carries its digest line with the loot lines; a run that did not start from main says so', () => {
        const line = findingLine(
            { result: stalled('cap'), status: null },
            { objective: 'o', leg: 'c', save: null, startedFrom: 'shadow-save', loot: ['pickup Yellow bead failed'] },
        );
        expect(line.digest).toBe(
            'ground in view: Yellow bead d0 reachable; pack 27/28, 1 free: Logs; recent loot/pickup: pickup Yellow bead failed',
        );
        expect(line.start).toBe('shadow-save');
        // the fields the conductor's monitor reads are unchanged
        expect(line).toMatchObject({ kind: 'shadow-finding', leg: 'c', stop: 'cap', reason: 'no progress' });
    });

    test('no digest on a result without one; no start for a sync from main', () => {
        const line = findingLine(
            { result: failed(20), status: null },
            { objective: 'o', leg: 'c', save: null, startedFrom: 'main-sync' },
        );
        expect(line.digest).toBeUndefined();
        expect(line.start).toBeUndefined();
    });
});
