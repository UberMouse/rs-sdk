import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod/v4';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { type Effect, TimelineDriver } from '../../core/drivers/timeline';
import { send, wait } from '../../core/op';
import { definePlan, phase, type PlanDef, type PlanResult } from '../../lib/plan';
import { describeStop, type StopCondition } from '../../lib/stop';
import {
    BANK_RESUME,
    defineRoute,
    effectivePlan,
    type FailureLedger,
    failureReason,
    type Leg,
    PROGRESS_CEILING,
    type LegFailure,
    type LegRun,
    nextLeg,
    repeatBlockReason,
    repeatFailureBlock,
    repeatRefusal,
    type RouteDeps,
    type RouteResult,
    routeEndStatus,
    type RouteStatusUpdate,
    routeCheck,
    routeReadsBank,
    routeView,
    routeWarnings,
    runRoute,
} from '../../lib/route';
import { predicateReads } from '../../lib/predicate-reads';
import { routeStatusPath, routeStatusTemp, writeRouteStatus } from '../../lib/route-status';
import { defineTask, type TaskStatus } from '../../lib/task';
import { countItems } from '../../lib/util';
import { appendRunLine } from '../../lib/journal';
import { shortNeeds } from '../../lib/plan/kit';
import { PLAN_SETTLE_TICKS } from '../../lib/plan/settle';
import shopTask from '../../tasks/shop';
import { act } from '../core/fixtures';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const LOGS = /^Logs$/;
const logs = (s: BotWorldState) => countItems(s, LOGS);

/** A log a send, until stopped. */
const chop = defineTask({
    name: 'chop',
    description: 'route test producer',
    params: z.object({}),
    steps: [
        {
            name: 'chop',
            when: () => true,
            *run(ctx) {
                const n = logs(ctx.state());
                yield* send(act('chop'));
                const w = yield* wait('a log', s => logs(s) > n, 5);
                if (w.kind === 'timeout') return { fail: 'no log' };
            },
        },
    ],
});

const addLog = (action: BotAction): Effect | undefined =>
    action.reason === 'chop'
        ? s =>
              world(s)
                  .inv('Logs', logs(s) + 1)
                  .build()
        : undefined;

/** A log and 25 Woodcutting XP a chop, a level each 50 XP. */
const chopXp = (action: BotAction): Effect | undefined =>
    action.reason === 'chop'
        ? s => {
              const xp = (s.skills.find(k => k.name === 'Woodcutting')?.experience ?? 0) + 25;
              return world(s)
                  .inv('Logs', logs(s) + 1)
                  .skill('Woodcutting', 1 + Math.floor(xp / 50), xp)
                  .build();
          }
        : undefined;

const chopPlan = (name = 'chop-forever'): PlanDef => definePlan({ name, phases: [phase(chop, {})] });

const level = (skill: string, n: number) => (v: { level(s: string): number }) => v.level(skill) >= n;

/** A plan result with the fields the route reads; the rest are a task result's empties. */
function planResult(status: TaskStatus, reason: string, extra: Partial<PlanResult> = {}): PlanResult {
    return {
        task: 'plan',
        bot: 'tester',
        runId: 'run',
        status,
        reason,
        params: {},
        durationMs: 0,
        loops: 0,
        stepRuns: {},
        lastStep: null,
        xpGained: {},
        levelsGained: {},
        inventoryDelta: {},
        finalPos: null,
        hp: null,
        inCombat: null,
        screenshots: [],
        logFile: '/logs/run.ndjson',
        phases: [],
        recent: [],
        ...extra,
    };
}

const BASE = world().tick(100).skill('Attack', 1).skill('Mining', 1).skill('Smithing', 1).skill('Magic', 1);

/**
 * Deps over one mutable state: each leg or prep run applies its scripted effect (by name) to the state, moves the
 * tick on by 50 and ends with its scripted result. Records every effect the route caused, in order.
 */
function scripted(
    start: BotWorldState,
    runs: Record<string, { to?: (s: BotWorldState) => BotWorldState; result?: PlanResult }>,
    over: Partial<RouteDeps> = {},
) {
    let state = start;
    const calls: string[] = [];
    const runOne = async (lr: LegRun) => {
        const name = lr.prepFor ? `${lr.prepFor}/${lr.leg.name}` : lr.leg.name;
        calls.push(`run ${name}`);
        const script = runs[name] ?? {};
        state = { ...(script.to?.(state) ?? state), tick: state.tick + 50 };
        return script.result ?? planResult('done', 'plan until met', { runId: `run-${name}` });
    };
    const deps: RouteDeps = {
        bot: 'tester',
        tickMs: 200,
        stops: [],
        plan: spec => chopPlan(spec.plan ?? 'draft'),
        readState: () => state,
        runLeg: runOne,
        runPrep: runOne,
        appendJournal: row => void calls.push(`journal ${row.leg}`),
        epilogue: r => void calls.push(`epilogue ${r.runId}`),
        ...over,
    };
    return { deps, calls, state: () => state };
}

const setLevel = (skill: string, n: number) => (s: BotWorldState) => world(s).skill(skill, n).build();

const LEGS: Leg[] = [
    { name: 'attack', plan: 'attack-plan', until: level('Attack', 10) },
    { name: 'mining', plan: 'mining-plan', until: level('Mining', 10) },
    { name: 'smithing', plan: 'smithing-plan', until: level('Smithing', 10) },
];

describe('defineRoute', () => {
    test("its spells go on every leg and prep but where one has its own, and a plan's refusal stands", () => {
        const keep = [() => ({ 'Law rune': 5 })];
        const prep = { name: 'p', plan: 'x', until: () => true };
        const { legs } = defineRoute({
            name: 'r',
            spells: true,
            legs: [
                { name: 'a', plan: 'x', until: () => true, prep: [prep] },
                {
                    name: 'b',
                    plan: 'x',
                    until: () => true,
                    spells: { keep },
                    prep: [prep, { ...prep, name: 'q', spells: false }],
                },
                { name: 'c', plan: 'x', until: () => true, spells: false },
            ],
        });
        expect(legs.map(l => [l.spells, ...(l.prep ?? []).map(p => p.spells)])).toEqual([
            [{}, {}],
            [{ keep }, { keep }, false],
            [false],
        ]);
        expect(effectivePlan(chopPlan(), legs[1]!).def.spells).toEqual({ keep });
        expect(effectivePlan({ ...chopPlan(), spells: false }, legs[1]!).def.spells).toBe(false);
        // a route without the field: its plans walk
        expect(
            defineRoute({ name: 'r', legs: [{ name: 'a', plan: 'x', until: () => true }] }).legs[0]!.spells,
        ).toBeUndefined();
    });
    test('a leg names exactly one thing to run, unless it is a skip placeholder', () => {
        expect(() => defineRoute({ name: 'r', legs: [{ name: 'a', until: () => true }] })).toThrow(/exactly one/);
        expect(() =>
            defineRoute({ name: 'r', legs: [{ name: 'a', plan: 'p', draft: 'd.ts', until: () => true }] }),
        ).toThrow(/exactly one/);
        expect(defineRoute({ name: 'r', legs: [{ name: 'a', until: () => true, skip: 'later' }] }).legs).toHaveLength(
            1,
        );
    });

    test('leg names are distinct', () => {
        const leg = { name: 'a', plan: 'p', until: () => true };
        expect(() => defineRoute({ name: 'r', legs: [leg, leg] })).toThrow(/used twice/);
    });
});

describe('nextLeg', () => {
    test('resume starts at the first unmet leg, the ones before skipped as until met', () => {
        const view = routeView(BASE.skill('Attack', 20).build(), null);
        const { skipped, pending } = nextLeg(LEGS, view);
        expect(skipped.map(s => [s.leg.name, s.reason])).toEqual([['attack', 'until met']]);
        expect(pending.map(l => l.name)).toEqual(['mining', 'smithing']);
    });

    test('from forces the start leg though an earlier one is unmet', () => {
        const { skipped, pending } = nextLeg(LEGS, routeView(BASE.build(), null), 'smithing');
        expect(skipped.map(s => s.leg.name)).toEqual(['attack', 'mining']);
        expect(skipped[0]!.reason).toMatch(/before --from smithing/);
        expect(pending.map(l => l.name)).toEqual(['smithing']);
        expect(() => nextLeg(LEGS, routeView(BASE.build(), null), 'fishing')).toThrow(/no leg "fishing"/);
    });

    test('a skip leg never counts as unmet', () => {
        const legs: Leg[] = [{ name: 'herblore', until: () => false, skip: 'not written' }, ...LEGS];
        const view = routeView(BASE.skill('Attack', 20).build(), null);
        const { skipped, pending } = nextLeg(legs, view);
        expect(skipped.map(s => [s.leg.name, s.reason])).toEqual([
            ['herblore', 'not written'],
            ['attack', 'until met'],
        ]);
        expect(pending[0]!.name).toBe('mining');
    });
});

describe('runRoute', () => {
    test('runs the pending legs back to back, the met ones skipped, and completes', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const { deps, calls } = scripted(BASE.skill('Attack', 20).build(), {
            mining: { to: setLevel('Mining', 10) },
            smithing: { to: setLevel('Smithing', 10) },
        });
        const r = await runRoute(route, deps);
        expect(r.stop).toEqual({
            kind: 'complete',
            leg: null,
            reason: 'every leg done or skipped',
            resume: expect.any(String),
        });
        expect(r.status).toBe('done');
        expect(r.legs.map(l => [l.leg, l.status, l.reason])).toEqual([
            ['attack', 'skipped', 'until met'],
            ['mining', 'done', 'plan until met'],
            ['smithing', 'done', 'plan until met'],
        ]);
        // each leg's journal line is written before the next leg starts; a clean done leg runs no epilogue
        expect(calls).toEqual(['run mining', 'journal mining', 'run smithing', 'journal smithing']);
        expect(r.ticks).toBe(100);
        expect(r.legs[1]!.ticks).toBe(50);
    });

    test('requires-unmet stops before anything acts: no leg, no prep, no epilogue, no journal', async () => {
        const route = defineRoute({
            name: 'r',
            legs: [
                {
                    name: 'mining',
                    plan: 'mining-plan',
                    until: level('Mining', 10),
                    requires: { 'Attack 60+': level('Attack', 60) },
                    prep: [{ name: 'kit', plan: 'kit-plan', until: () => false }],
                },
            ],
        });
        const { deps, calls, state } = scripted(BASE.build(), {});
        const before = state();
        const r = await runRoute(route, deps);
        expect(calls).toEqual([]);
        expect(state()).toBe(before);
        expect(r.stop.kind).toBe('requires-unmet');
        expect(r.stop.leg).toBe('mining');
        expect(r.stop.reason).toContain('Attack 60+');
        expect(r.status).toBe('failed');
        expect(r.legs).toEqual([]);
    });

    test('a failed leg stops the route and the next leg never runs', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const { deps, calls } = scripted(BASE.build(), {
            attack: { result: planResult('failed', 'phase fight failed 3 times', { runId: 'run-attack' }) },
        });
        const r = await runRoute(route, deps);
        expect(r.stop).toMatchObject({ kind: 'failed', leg: 'attack', reason: 'phase fight failed 3 times' });
        expect(r.status).toBe('failed');
        expect(calls).toEqual(['run attack', 'journal attack', 'epilogue run-attack']);
        expect(r.legs.map(l => l.leg)).toEqual(['attack']);
    });

    test('a stuck leg stops the route with kind stuck', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const { deps } = scripted(BASE.build(), { attack: { result: planResult('stuck', 'no progress') } });
        const r = await runRoute(route, deps);
        expect(r.stop.kind).toBe('stuck');
        expect(r.status).toBe('stuck');
    });

    test('a plan prep end carries its code into the leg row and the stop', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const { deps } = scripted(BASE.build(), {
            attack: { result: planResult('failed', 'plan needs 1 Pot (held 0)', { code: 'plan-needs' }) },
        });
        const r = await runRoute(route, deps);
        expect(r.stop).toMatchObject({
            kind: 'failed',
            code: 'plan-needs',
            reason: 'plan-needs: plan needs 1 Pot (held 0)',
        });
        expect(r.legs[0]!.code).toBe('plan-needs');
    });

    test("a plan that ran out of work (plan-idle) is done for the route when the leg's until holds", async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const idle = planResult('failed', 'nothing left to do: fight done; plan until not met', {
            code: 'plan-idle',
            ranOut: true,
        });
        const { deps, calls } = scripted(BASE.build(), {
            attack: { to: setLevel('Attack', 10), result: idle },
            mining: { to: setLevel('Mining', 10) },
            smithing: { to: setLevel('Smithing', 10) },
        });
        const r = await runRoute(route, deps);
        expect(r.stop.kind).toBe('complete');
        expect(r.legs[0]).toMatchObject({
            status: 'done',
            reason: "nothing left to do: fight done; plan until not met; the leg's until holds",
        });
        expect(r.legs[0]!.code).toBeUndefined();
        expect(calls).not.toContain('epilogue run');
    });

    test("a plan done short of the leg's until goes on when the leg's enough holds", async () => {
        for (const [enough, stop] of [
            [() => true, 'complete'],
            [() => false, 'leg-incomplete'],
        ] as const) {
            const legs: Leg[] = [{ ...LEGS[0]!, enough }];
            const { deps } = scripted(BASE.build(), {});
            const r = await runRoute(defineRoute({ name: 'r', legs }), deps);
            expect(r.stop.kind).toBe(stop);
        }
    });

    test("a plan out of work short of the leg's until goes on when the leg's enough holds", async () => {
        const stuck = planResult('failed', 'nothing left to do', { code: 'plan-idle', ranOut: true });
        for (const [enough, stop] of [
            [() => true, 'complete'],
            [() => false, 'leg-incomplete'],
        ] as const) {
            const legs: Leg[] = [{ ...LEGS[0]!, enough }];
            const { deps } = scripted(BASE.build(), { attack: { result: stuck } });
            const r = await runRoute(defineRoute({ name: 'r', legs }), deps);
            expect(r.stop.kind).toBe(stop);
        }
    });

    test("a plan's dead end is gone on after only when the leg names it", async () => {
        const dead = planResult('failed', 'dead end "sold-out"', {
            code: 'plan-idle',
            ranOut: true,
            deadEnd: 'sold-out',
        });
        for (const [deadEnds, stop] of [
            [['no-coins', 'sold-out'], 'complete'],
            [['no-coins'], 'leg-incomplete'],
            [undefined, 'leg-incomplete'],
        ] as const) {
            const legs: Leg[] = [{ ...LEGS[0]!, ...(deadEnds && { deadEnds }) }];
            const { deps } = scripted(BASE.build(), { attack: { result: dead } });
            const r = await runRoute(defineRoute({ name: 'r', legs }), deps);
            expect(r.stop.kind).toBe(stop);
            expect(r.legs[0]!.status).toBe(stop === 'complete' ? 'done' : 'failed');
        }
    });

    test('a leg with restartsOnDeath runs again after a death, that many times', async () => {
        const died = planResult('failed', 'died', { code: 'died' });
        for (const [restarts, runs] of [
            [undefined, 1],
            [2, 3],
        ] as const) {
            const legs: Leg[] = [{ ...LEGS[0]!, ...(restarts && { restartsOnDeath: restarts }) }];
            const { deps, calls } = scripted(BASE.build(), { attack: { result: died } });
            const r = await runRoute(defineRoute({ name: 'r', legs }), deps);
            expect(r.stop).toMatchObject({ leg: 'attack', code: 'died' });
            expect(calls.filter(c => c === 'run attack')).toHaveLength(runs);
        }
    });

    test("a plan that ran out of work with the leg's until unmet stops leg-incomplete, with a digest", async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const extra = { code: 'plan-idle' as const, ranOut: true as const };
        const idle = failedIn('fight', 'nothing left to do: fight done; plan until not met', extra);
        const ledger = memLedger();
        const { deps } = scripted(BASE.build(), { attack: { result: idle } }, { failures: ledger.open() });
        const r = await runRoute(route, deps);
        expect(r.stop).toMatchObject({
            kind: 'leg-incomplete',
            leg: 'attack',
            code: 'plan-idle',
            reason: "plan ran out of work with the leg's until unmet: nothing left to do: fight done; plan until not met",
        });
        expect(r.digest).toBeDefined();
        expect(ledger.records.get('attack')).toMatchObject({ phase: 'fight', count: 1 });
    });

    test("a plan that stalled stays a stop though the leg's until holds", async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const stall = failedIn('fight', 'fight looked 20 times in a row', { code: 'plan-idle' });
        const { deps, calls } = scripted(BASE.build(), { attack: { to: setLevel('Attack', 10), result: stall } });
        const r = await runRoute(route, deps);
        expect(r.stop).toMatchObject({ kind: 'failed', leg: 'attack', code: 'plan-idle' });
        expect(r.legs[0]!.status).toBe('failed');
        expect(calls).not.toContain('run mining');
    });

    test('a plan ended under attack is recorded under the phase it names, not its last run', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const extra = { code: 'under-attack' as const, failedPhase: 'bank' };
        const ledger = memLedger();
        const { deps } = scripted(
            BASE.build(),
            { attack: { result: failedIn('fight', 'bank: refused under attack', extra) } },
            { failures: ledger.open() },
        );
        await runRoute(route, deps);
        expect(ledger.records.get('attack')).toMatchObject({ phase: 'bank' });
    });

    test('leg-incomplete when the plan ends done with the leg until unmet', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const { deps, calls } = scripted(BASE.build(), {
            attack: { result: planResult('done', 'nothing left to do: fight done (out of food)') },
        });
        const r = await runRoute(route, deps);
        expect(r.stop).toMatchObject({ kind: 'leg-incomplete', leg: 'attack' });
        expect(r.stop.reason).toContain('out of food');
        expect(calls).not.toContain('run mining');
    });

    test('prep runs only when the leg is pending and the prep until is unmet', async () => {
        const prepped: Leg[] = [
            {
                name: 'attack',
                plan: 'attack-plan',
                until: level('Attack', 10),
                prep: [{ name: 'kit', plan: 'kit-plan', until: v => v.held('Bronze sword') > 0 }],
            },
            {
                name: 'mining',
                plan: 'mining-plan',
                until: level('Mining', 10),
                prep: [
                    { name: 'pickaxe', plan: 'kit-plan', until: v => v.held('Bronze pickaxe') > 0 },
                    { name: 'coins', plan: 'kit-plan', until: v => v.coins >= 100 },
                ],
            },
        ];
        const route = defineRoute({ name: 'r', legs: prepped });
        const { deps, calls } = scripted(BASE.skill('Attack', 20).inv('Bronze pickaxe').build(), {
            'mining/coins': { to: s => world(s).inv('Coins', 100).build() },
            mining: { to: setLevel('Mining', 10) },
        });
        const r = await runRoute(route, deps);
        // attack is met, so its prep never runs; the pickaxe is held, so only the coins prep runs
        expect(calls).toEqual(['run mining/coins', 'journal mining/coins', 'run mining', 'journal mining']);
        expect(r.legs.map(l => l.leg)).toEqual(['attack', 'mining/coins', 'mining']);
        expect(r.stop.kind).toBe('complete');
    });

    test('a failed prep stops the route prep-failed before the leg', async () => {
        const route = defineRoute({
            name: 'r',
            legs: [{ ...LEGS[0]!, prep: [{ name: 'kit', plan: 'kit-plan', until: () => false }] }],
        });
        const { deps, calls } = scripted(BASE.build(), {
            'attack/kit': {
                result: planResult('failed', 'plan kit: no Bronze sword in the bank', { code: 'plan-kit' }),
            },
        });
        const r = await runRoute(route, deps);
        expect(r.stop).toMatchObject({ kind: 'prep-failed', leg: 'attack', code: 'plan-kit' });
        expect(calls).not.toContain('run attack');
    });

    test('a skip leg is reported with its reason and the route goes on', async () => {
        const route = defineRoute({
            name: 'r',
            legs: [LEGS[0]!, { name: 'herblore', until: () => false, skip: 'herblore plan not written yet' }, LEGS[1]!],
        });
        const { deps, calls } = scripted(BASE.build(), {
            attack: { to: setLevel('Attack', 10) },
            mining: { to: setLevel('Mining', 10) },
        });
        const r = await runRoute(route, deps);
        expect(r.legs.map(l => [l.leg, l.status, l.reason])).toEqual([
            ['attack', 'done', 'plan until met'],
            ['herblore', 'skipped', 'herblore plan not written yet'],
            ['mining', 'done', 'plan until met'],
        ]);
        expect(calls).not.toContain('run herblore');
        expect(r.stop.kind).toBe('complete');
    });

    test('maxTicks reaches the leg as a ticks stop, and the route counts its own --until across legs', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS.map(l => ({ ...l, maxTicks: 1000 })) });
        const seen: LegRun[] = [];
        const { deps } = scripted(BASE.build(), {
            attack: { to: setLevel('Attack', 10) },
            mining: { result: planResult('done', 'reached 20 ticks') },
        });
        const r = await runRoute(route, {
            ...deps,
            stops: [{ kind: 'ticks', ticks: 70 }],
            runLeg: lr => (seen.push(lr), deps.runLeg(lr)),
        });
        expect(seen[0]!.stops).toEqual([
            { kind: 'ticks', ticks: 1000 },
            { kind: 'ticks', ticks: 70 },
        ]);
        // the attack leg took 50 ticks: 20 are left for mining, which then hits the route stop
        expect(seen[1]!.stops).toEqual([
            { kind: 'ticks', ticks: 1000 },
            { kind: 'ticks', ticks: 20 },
        ]);
        expect(r.stop).toMatchObject({ kind: 'cap', leg: 'mining', reason: 'reached 20 ticks' });
    });

    test('route stops in minutes are refused', async () => {
        const { deps } = scripted(BASE.build(), {});
        await expect(
            runRoute(defineRoute({ name: 'r', legs: LEGS }), { ...deps, stops: [{ kind: 'minutes', minutes: 1 }] }),
        ).rejects.toThrow(/ticks/);
    });

    test('killed between legs stops the route killed, and the kill path adds up the legs so far', async () => {
        let killed = false;
        let soFar: ((reason: string) => RouteResult) | undefined;
        const { deps } = scripted(BASE.build(), { attack: { to: setLevel('Attack', 10) } });
        const r = await runRoute(defineRoute({ name: 'r', legs: LEGS }), {
            ...deps,
            killed: () => killed,
            onKillable: f => (soFar = f),
            runLeg: async lr => {
                const out = await deps.runLeg(lr);
                killed = true;
                return out;
            },
        });
        expect(r.stop).toMatchObject({ kind: 'killed', leg: 'mining' });
        expect(r.status).toBe('stopped');
        expect(soFar!('SIGTERM').legs.map(l => l.leg)).toEqual(['attack']);
    });

    test('a kill mid-leg counts the leg in progress as the last row', async () => {
        let mid: RouteResult | undefined;
        let soFar: Parameters<NonNullable<RouteDeps['onKillable']>>[0] | undefined;
        const { deps } = scripted(BASE.build(), {});
        await runRoute(defineRoute({ name: 'r', legs: LEGS }), {
            ...deps,
            onKillable: f => (soFar = f),
            runLeg: async lr => {
                const out = await deps.runLeg(lr);
                mid = soFar!('SIGTERM', {
                    run: lr,
                    result: planResult('error', 'killed: SIGTERM', { runId: 'run-a' }),
                });
                return out;
            },
        });
        expect(mid!.stop).toMatchObject({ kind: 'killed', leg: 'attack', reason: 'SIGTERM' });
        expect(mid!.status).toBe('stopped');
        expect(mid!.legs).toEqual([
            expect.objectContaining({ leg: 'attack', status: 'error', runId: 'run-a', ticks: 50 }),
        ]);
        // the route's total counts the leg in progress too
        expect(mid!.ticks).toBe(50);
    });

    test('a kill path that cannot read the state still returns the route so far', async () => {
        let mid: RouteResult | undefined;
        let soFar: Parameters<NonNullable<RouteDeps['onKillable']>>[0] | undefined;
        let gone = false;
        const { deps } = scripted(BASE.build(), { attack: { to: setLevel('Attack', 10) } });
        await runRoute(defineRoute({ name: 'r', legs: LEGS }), {
            ...deps,
            readState: () => {
                if (gone) throw new Error('client gone');
                return deps.readState();
            },
            onKillable: f => (soFar = f),
            runLeg: async lr => {
                const out = await deps.runLeg(lr);
                if (lr.leg.name === 'mining') {
                    gone = true;
                    mid = soFar!('SIGTERM', { run: lr, result: planResult('error', 'killed: SIGTERM') });
                    gone = false;
                }
                return out;
            },
        });
        expect(mid!.legs.map(l => l.leg)).toEqual(['attack', 'mining']);
        // the attack leg's 50 ticks; mining's own are unknown without a state, so it counts to the last one read
        expect(mid!.ticks).toBe(50);
        expect(mid!.legs[1]!.ticks).toBe(0);
    });

    test('a journal line that fails to write is a warning and the route goes on', async () => {
        const { deps } = scripted(BASE.build(), {
            attack: { to: setLevel('Attack', 10) },
            mining: { to: setLevel('Mining', 10) },
            smithing: { to: setLevel('Smithing', 10) },
        });
        const r = await runRoute(defineRoute({ name: 'r', legs: LEGS }), {
            ...deps,
            appendJournal: row => {
                if (row.leg === 'mining') throw new Error('disk full');
            },
        });
        expect(r.stop.kind).toBe('complete');
        expect(r.legs.map(l => l.leg)).toEqual(['attack', 'mining', 'smithing']);
        expect(r.warnings).toEqual(['mining: journal line not written: disk full']);
    });

    test('the route moves its bank record on by each run, so a bank until sees what the leg banked', async () => {
        const legs: Leg[] = [
            { name: 'ore', plan: 'ore-plan', until: v => (v.bank('Iron ore') ?? 0) >= 100 },
            { name: 'bars', plan: 'bar-plan', until: v => (v.bank('Iron bar') ?? 0) >= 50 },
        ];
        const seen: (ReadonlyMap<string, number> | null)[] = [];
        const { deps } = scripted(BASE.build(), {
            ore: { result: planResult('done', 'plan until met', { bankDelta: { 'Iron ore': 90 } }) },
            bars: { result: planResult('done', 'plan until met', { bankDelta: { 'Iron ore': -100, 'Iron bar': 50 } }) },
        });
        const r = await runRoute(defineRoute({ name: 'r', legs }), {
            ...deps,
            bank: new Map([['Iron ore', 10]]),
            runLeg: lr => (seen.push(lr.bank), deps.runLeg(lr)),
        });
        expect(r.stop.kind).toBe('complete');
        expect(seen).toEqual([new Map([['Iron ore', 10]]), new Map([['Iron ore', 100]])]);
    });

    test('after an epilogue banked, no later leg is handed the record', async () => {
        const legs: Leg[] = [
            { name: 'ore', plan: 'ore-plan', until: level('Mining', 10) },
            { name: 'bars', plan: 'bar-plan', until: level('Smithing', 10) },
        ];
        const epilogue = { actions: ['deposited Iron ore'] } as unknown as PlanResult['epilogue'];
        const seen: (ReadonlyMap<string, number> | null)[] = [];
        const { deps } = scripted(BASE.build(), {
            ore: { to: setLevel('Mining', 10), result: planResult('done', 'plan until met', { epilogue }) },
            bars: { to: setLevel('Smithing', 10) },
        });
        const r = await runRoute(defineRoute({ name: 'r', legs }), {
            ...deps,
            bank: new Map([['Iron ore', 10]]),
            runLeg: lr => (seen.push(lr.bank), deps.runLeg(lr)),
        });
        expect(r.stop.kind).toBe('complete');
        expect(seen).toEqual([new Map([['Iron ore', 10]]), null]);
    });

    test('a bank delta that takes the record below 0 is a warning', async () => {
        const legs: Leg[] = [{ name: 'ore', plan: 'ore-plan', until: v => (v.bank('Iron bar') ?? 0) >= 5 }];
        const { deps } = scripted(BASE.build(), {
            ore: { result: planResult('done', 'plan until met', { bankDelta: { 'Iron ore': -10, 'Iron bar': 5 } }) },
        });
        const r = await runRoute(defineRoute({ name: 'r', legs }), { ...deps, bank: new Map([['Iron ore', 4]]) });
        expect(r.stop.kind).toBe('complete');
        expect(r.warnings).toEqual(['ore: bank record went below 0 (Iron ore -6): it was wrong before the run']);
    });

    test('a state read that fails after a leg ends the route failed, keeping the leg row and journal line', async () => {
        let gone = false;
        const { deps, calls } = scripted(BASE.build(), { attack: { to: setLevel('Attack', 10) } });
        const r = await runRoute(defineRoute({ name: 'r', legs: LEGS }), {
            ...deps,
            readState: () => {
                if (gone) throw new Error('no state: client gone');
                return deps.readState();
            },
            runLeg: async lr => {
                const out = await deps.runLeg(lr);
                gone = true;
                return out;
            },
        });
        expect(r.stop).toMatchObject({
            kind: 'failed',
            leg: 'attack',
            reason: 'state read failed: no state: client gone',
        });
        expect(r.stop.resume).toBe('rerun the same command');
        expect(r.status).toBe('failed');
        expect(r.legs.map(l => [l.leg, l.status])).toEqual([['attack', 'done']]);
        expect(calls).toEqual(['run attack', 'journal attack']);
    });

    test('a requires clash in a later leg refuses the route before any leg runs', async () => {
        const gated = definePlan({ name: 'gated', phases: [phase(chop, {})], requires: { 'Mining 10+': () => true } });
        const legs: Leg[] = [
            LEGS[0]!,
            { name: 'mining', plan: 'gated', until: level('Mining', 20), requires: { 'Mining 10+': () => true } },
        ];
        const { deps, calls } = scripted(BASE.build(), {});
        await expect(
            runRoute(defineRoute({ name: 'r', legs }), {
                ...deps,
                plan: spec => (spec.plan === 'gated' ? gated : chopPlan()),
            }),
        ).rejects.toThrow(/Mining 10\+/);
        expect(calls).toEqual([]);
    });

    test('with no bank record a bank until stays unknown: a delta is not a record', async () => {
        const legs: Leg[] = [
            { name: 'mine', plan: 'ore-plan', until: level('Mining', 10) },
            { name: 'ore', plan: 'ore-plan', until: v => (v.bank('Iron ore') ?? 0) >= 100 },
        ];
        const { deps, calls } = scripted(BASE.build(), {
            mine: {
                to: setLevel('Mining', 10),
                result: planResult('done', 'plan until met', { bankDelta: { 'Iron ore': 100 } }),
            },
        });
        const r = await runRoute(defineRoute({ name: 'r', legs }), deps);
        expect(r.stop).toMatchObject({ kind: 'failed', leg: 'ore' });
        expect(r.stop.reason).toContain('bank not read');
        expect(calls).toEqual(['run mine', 'journal mine']);
    });
});

describe('runRoute with runPlan', () => {
    const PLANS: Record<string, PlanDef> = { 'chop-forever': chopPlan() };

    /** Each leg runs its effective plan through the real runPlan on one scripted world. */
    function realDeps(driver: TimelineDriver): RouteDeps {
        const runOne = async (lr: LegRun) =>
            (
                await simulatePlan(lr.def, {
                    driver,
                    stops: lr.stops,
                    ...(lr.handover && { handover: lr.handover }),
                })
            ).result;
        return {
            bot: 'tester',
            stops: [],
            plan: spec => PLANS[spec.plan!]!,
            readState: () => driver.state(),
            runLeg: runOne,
            runPrep: runOne,
            appendJournal: () => {},
        };
    }

    test("the leg's until ends the plan done through the plan's own end", async () => {
        const driver = new TimelineDriver([BASE.build()], { react: addLog });
        const { def, stops } = effectivePlan(PLANS['chop-forever']!, {
            name: 'logs',
            plan: 'chop-forever',
            until: v => v.inv('Logs') >= 3,
        });
        const { result } = await simulatePlan(def, { driver, stops });
        expect(result.status).toBe('done');
        expect(result.reason).toBe('plan until met');
        expect(logs(driver.state())).toBe(3);
    });

    test("a plan with its own until is not cut by the leg's: the phases past the leg's goal still run", async () => {
        const driver = new TimelineDriver([BASE.build()], { react: addLog });
        const own = definePlan({ name: 'to-five', until: v => v.inv('Logs') >= 5, phases: [phase(chop, {})] });
        const route = defineRoute({
            name: 'r',
            legs: [{ name: 'logs', plan: 'to-five', until: v => v.inv('Logs') >= 3 }],
        });
        const r = await runRoute(route, { ...realDeps(driver), plan: () => own });
        expect(r.stop.kind).toBe('complete');
        expect(logs(driver.state())).toBe(5);
    });

    test("a plan whose own until is short of the leg's ends there: leg-incomplete", async () => {
        const driver = new TimelineDriver([BASE.build()], { react: addLog });
        const own = definePlan({ name: 'to-two', until: v => v.inv('Logs') >= 2, phases: [phase(chop, {})] });
        const route = defineRoute({
            name: 'r',
            legs: [{ name: 'logs', plan: 'to-two', until: v => v.inv('Logs') >= 3 }],
        });
        const r = await runRoute(route, { ...realDeps(driver), plan: () => own });
        expect(r.stop).toMatchObject({ kind: 'leg-incomplete', leg: 'logs' });
        expect(logs(driver.state())).toBe(2);
    });

    test('legs hand over on their until and the route completes', async () => {
        const driver = new TimelineDriver([BASE.build()], { react: addLog });
        const route = defineRoute({
            name: 'r',
            legs: [
                { name: 'two', plan: 'chop-forever', until: v => v.inv('Logs') >= 2 },
                { name: 'five', plan: 'chop-forever', until: v => v.inv('Logs') >= 5 },
            ],
        });
        const r = await runRoute(route, realDeps(driver));
        expect(r.stop.kind).toBe('complete');
        expect(r.legs.map(l => [l.leg, l.status, l.reason])).toEqual([
            ['two', 'done', 'plan until met'],
            ['five', 'done', 'plan until met'],
        ]);
        expect(logs(driver.state())).toBe(5);
    });

    /** The ticks each leg took, its settle included. */
    const legTicks = async (legs: Leg[], over: Partial<RouteDeps> = {}) => {
        const driver = new TimelineDriver([BASE.build()], { react: addLog });
        const r = await runRoute(defineRoute({ name: 'r', legs }), { ...realDeps(driver), ...over });
        expect(r.stop.kind).toBe('complete');
        return r.legs.map(l => l.ticks);
    };

    describe('the leg change', () => {
        const two: Leg = { name: 'two', plan: 'chop-forever', until: v => v.inv('Logs') >= 2 };
        const five: Leg = { name: 'five', plan: 'chop-forever', until: v => v.inv('Logs') >= 5 };
        test('a leg with its until met hands over in the tick it ends; the last one still settles its XP', async () => {
            const [alone] = await legTicks([two]);
            const [first, last] = await legTicks([two, five]);
            expect(alone! - first!).toBe(PLAN_SETTLE_TICKS);
            // three more logs, a tick each, and the settle
            expect(last).toBe(3 + PLAN_SETTLE_TICKS);
        });

        test('a skip leg after it is nothing to hand over to', async () => {
            const [alone] = await legTicks([two]);
            const [first] = await legTicks([two, { ...five, skip: 'not built' }]);
            expect(first).toBe(alone!);
        });

        test('a leg that ends on a task whose rewards come late settles before the next', async () => {
            const talks = definePlan({ name: 'talks', phases: [phase({ ...chop, name: 'talk' }, {})] });
            const plan = (s: { plan?: string }) => (s.plan === 'talks' ? talks : PLANS['chop-forever']!);
            const [alone] = await legTicks([two]);
            const [first] = await legTicks([{ ...two, plan: 'talks' }, five], { plan });
            expect(first).toBe(alone!);
        });
    });

    test('a leg that hits its maxTicks stops the route cap', async () => {
        const driver = new TimelineDriver([BASE.build()], { react: addLog });
        const route = defineRoute({
            name: 'r',
            legs: [{ name: 'many', plan: 'chop-forever', until: v => v.inv('Logs') >= 27, maxTicks: 6 }],
        });
        const r = await runRoute(route, realDeps(driver));
        expect(r.stop).toMatchObject({ kind: 'cap', leg: 'many', reason: 'reached 6 ticks' });
        expect(r.status).toBe('stopped');
        expect(r.legs[0]!.status).toBe('done');
    });

    const routeStops: StopCondition[] = [
        { kind: 'xp', skill: 'Woodcutting', amount: 50 },
        { kind: 'level', skill: 'Woodcutting', level: 3 },
    ];
    for (const stop of routeStops) {
        test(`a route ${stop.kind} stop reached inside a leg stops the route cap`, async () => {
            const driver = new TimelineDriver([BASE.skill('Woodcutting', 1, 0).build()], { react: chopXp });
            const route = defineRoute({
                name: 'r',
                legs: [{ name: 'many', plan: 'chop-forever', until: v => v.inv('Logs') >= 27 }],
            });
            const r = await runRoute(route, { ...realDeps(driver), stops: [stop] });
            expect(r.stop).toMatchObject({ kind: 'cap', leg: 'many', reason: `reached ${describeStop(stop)}` });
        });
    }

    test('an unmeasured tick length is said on the RESULT and on every status', async () => {
        const updates: RouteStatusUpdate[] = [];
        const driver = new TimelineDriver([BASE.build()], { react: addLog });
        const route = defineRoute({
            name: 'r',
            legs: [{ name: 'two', plan: 'chop-forever', until: v => v.inv('Logs') >= 2 }],
        });
        const r = await runRoute(route, {
            ...realDeps(driver),
            tickMsUnknown: true,
            writeStatus: u => void updates.push(u),
        });
        expect(r.tickMsUnknown).toBe(true);
        expect('tickMs' in r).toBe(false);
        expect(updates.length).toBeGreaterThan(0);
        expect(updates.every(u => u.tickMsUnknown === true)).toBe(true);
        expect(routeEndStatus(r, null).tickMsUnknown).toBe(true);
    });

    test('the RESULT has the shape of the design block', async () => {
        const driver = new TimelineDriver([BASE.build()], { react: addLog });
        const route = defineRoute({
            name: 'r',
            legs: [{ name: 'two', plan: 'chop-forever', until: v => v.inv('Logs') >= 2 }],
        });
        const r = await runRoute(route, { ...realDeps(driver), tickMs: 200 });
        expect(Object.keys(r).sort()).toEqual(
            ['task', 'status', 'bot', 'tickMs', 'stop', 'legs', 'ticks', 'idleTicksBetweenLegs', 'watchdog'].sort(),
        );
        expect(r.task).toBe('route:r');
        expect(Object.keys(r.stop).sort()).toEqual(['kind', 'leg', 'reason', 'resume']);
        expect(r.legs[0]).toMatchObject({
            leg: 'two',
            plan: 'chop-forever',
            status: 'done',
            ticksIdle: 0,
            runId: 'plan-1',
            logFile: '/logs/plan-1.ndjson',
            reason: 'plan until met',
            xpGained: {},
        });
        expect(r.legs[0]!.ticks).toBeGreaterThan(0);
        expect(r.legs[0]!.timeShare?.total).toBeGreaterThan(0);
        expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    });
});

/** Coins banked, read through a helper the predicate's own text does not show. */
const banked = (v: { bank(i: string): number | undefined }) => v.bank('Coins') ?? 0;

/** A resolver over these plans. */
const resolve = (plans: Record<string, PlanDef>) => (spec: { plan?: string }) =>
    spec.plan && plans[spec.plan] ? { def: plans[spec.plan]! } : undefined;

describe('effectivePlan', () => {
    test('a leg requires key the plan has too is refused, and the lint says so', () => {
        const plan = definePlan({ name: 'p', phases: [phase(chop, {})], requires: { 'Mining 10+': () => true } });
        const leg = { name: 'a', plan: 'p', until: level('Mining', 20), requires: { 'Mining 10+': () => false } };
        expect(() => effectivePlan(plan, leg)).toThrow(/Mining 10\+/);
        const w = routeWarnings(defineRoute({ name: 'r', legs: [leg] }), () => ({ def: plan }));
        expect(w.some(x => x.startsWith('requires-collision: leg "a"'))).toBe(true);
    });
});

describe('predicateReads', () => {
    test('finds reads through destructuring, helpers and both sides of a short circuit', () => {
        expect([...predicateReads(({ inv }) => inv('Logs') > 3)]).toEqual(['inv']);
        expect(predicateReads(v => banked(v) > 5).has('bank')).toBe(true);
        const both = predicateReads(v => v.level('Magic') >= 66 && (v.bank('Nature rune') ?? 0) > 0);
        expect([...both].sort()).toEqual(['bank', 'level']);
    });
});

const died = async () => ({ status: 'failed' as const, reason: 'bank open: died', result: {} as never });

const toOre = () => {
    let opens = 0;
    return {
        opens: () => opens,
        openBank: async () => (opens++, { bank: new Map([['Iron ore', 100]]), result: {} as never }),
    };
};
const hauled = (s: BotWorldState) =>
    world(s)
        .player({ at: { x: 3000, z: 3000 } })
        .build();
const oreBanked = (v: { bank(i: string): number | undefined }) => (v.bank('Iron ore') ?? 0) >= 100;
const inBank = (v: { x: number }) => v.x === 3000;
const ranOut = () => failedIn('fight', 'nothing left to do; plan until not met', { code: 'plan-idle', ranOut: true });
const atLevel: Leg[] = [{ name: 'ore', plan: 'p', until: v => v.level('Mining') >= 10 && oreBanked(v) }];
const refusedOpen = async () => ({ unread: 'no bank a walk reaches', result: {} as never });
const cappedOpen = async () => ({ status: 'stopped' as const, reason: 'reached 5 ticks', result: {} as never });

describe('a bank the open before the route could not reach', () => {
    const legs: Leg[] = [
        { name: 'mining', plan: 'p', until: level('Mining', 10) },
        { name: 'ore', plan: 'p', until: v => (v.bank('Iron ore') ?? 0) >= 100 },
    ];
    const route = defineRoute({ name: 'r', legs });
    const runs = { mining: { to: setLevel('Mining', 10) } };
    const moved = (s: BotWorldState) =>
        world(setLevel('Mining', 10)(s))
            .player({ at: { x: 3000, z: 3000 } })
            .build();

    test('is read again before the leg that asks after it', async () => {
        let opens = 0;
        const openBank = async () => (opens++, { bank: new Map([['Iron ore', 100]]), result: {} as never });
        const { deps, calls } = scripted(BASE.build(), { mining: { to: moved } }, { openBank, bankUnread: 'x' });
        const r = await runRoute(route, deps);
        expect(opens).toBe(1);
        expect(r.stop.kind).toBe('complete');
        expect(calls).not.toContain('run ore');
    });

    test('is not tried again from the tile it was refused on: an until that hangs on it stops the route', async () => {
        let opens = 0;
        const openBank = async () => (opens++, { unread: 'x', result: {} as never });
        const { deps, calls } = scripted(BASE.build(), runs, { openBank, bankUnread: 'walk failed' });
        const r = await runRoute(route, deps);
        expect(opens).toBe(0);
        // the leg that reads no bank runs; the one that hangs on it is neither run nor skipped
        expect(calls).toEqual(['run mining', 'journal mining']);
        expect(r.status).toBe('failed');
        expect(r.stop).toMatchObject({
            kind: 'failed',
            leg: 'ore',
            reason: 'bank not read (walk failed): cannot judge leg "ore" until without it',
        });
        expect(r.stop.resume).toBe(BANK_RESUME);
    });

    test('is said in the RESULT warnings', async () => {
        const { deps } = scripted(BASE.build(), runs, { bankUnread: 'walk failed' });
        const r = await runRoute(defineRoute({ name: 'r', legs: [legs[0]!] }), deps);
        expect(r.stop.kind).toBe('complete');
        expect(r.warnings).toContain('bank not read before the route: walk failed');
    });

    test('an unknown until stops with nothing run, --from too, after trying the open where the bot is now', async () => {
        const { deps, calls } = scripted(BASE.build(), runs, { openBank: refusedOpen });
        const r = await runRoute(route, { ...deps, from: 'ore' });
        expect(calls).toEqual([]);
        expect(r.stop.reason).toContain('bank not read (no bank a walk reaches): cannot judge leg "ore" until');
    });

    test('an old bank record judges what cannot be judged otherwise, once no bank can be reached', async () => {
        const oldBank = new Map([['Iron ore', 100]]);
        const past = scripted(BASE.build(), runs, { openBank: refusedOpen, oldBank });
        const r = await runRoute(route, { ...past.deps, from: 'ore' });
        expect(r.stop.kind).toBe('complete');
        expect(past.calls).toEqual([]);
        expect(r.warnings?.join()).toContain('judged by an old bank record');
        // a bank that opens is what counts
        const opened = scripted(BASE.build(), runs, {
            openBank: async () => ({ bank: new Map(), result: {} as never }),
            oldBank,
        });
        const ran = await runRoute(route, { ...opened.deps, from: 'ore' });
        expect(ran.legs.find(l => l.leg === 'ore')?.status).not.toBe('skipped');
    });

    test('a predicate decided without the bank goes on', async () => {
        const decided: Leg[] = [
            { name: 'met', plan: 'p', until: v => v.level('Mining') >= 1 || (v.bank('Iron ore') ?? 0) >= 100 },
            { name: 'mining', plan: 'p', until: v => v.level('Mining') >= 10 && (v.bank('Iron ore') ?? 0) >= 0 },
        ];
        const { deps, calls } = scripted(BASE.build(), runs, { bankUnread: 'x' });
        const r = await runRoute(defineRoute({ name: 'r', legs: decided }), deps);
        expect(r.stop.kind).toBe('complete');
        expect(calls).toEqual(['run mining', 'journal mining']);
    });

    test('a negated bank test is not skipped as met', async () => {
        const alch: Leg[] = [{ name: 'alch', plan: 'p', until: v => (v.bank('Iron platebody') ?? 0) === 0 }];
        expect(nextLeg(alch, routeView(BASE.build(), null)).pending.map(l => l.name)).toEqual(['alch']);
        const { deps, calls } = scripted(BASE.build(), {}, { bankUnread: 'x' });
        const r = await runRoute(defineRoute({ name: 'r', legs: alch }), deps);
        expect(calls).toEqual([]);
        expect(r.stop).toMatchObject({ kind: 'failed', leg: 'alch' });
        expect(r.legs).toEqual([]);
    });

    test('a prep that moved the bot has the bank read before its until is judged', async () => {
        const prepped: Leg[] = [
            {
                name: 'smith',
                plan: 'p',
                until: level('Smithing', 10),
                prep: [{ name: 'haul', plan: 'p', until: v => !inBank(v) && oreBanked(v) }],
            },
        ];
        const bank = toOre();
        // unknown only after the run: before it the bot is at the bank tile, where the prep's until is plainly unmet
        const { deps, calls } = scripted(
            hauled(BASE.build()),
            {
                'smith/haul': {
                    to: s =>
                        world(s)
                            .player({ at: { x: 3100, z: 3000 } })
                            .build(),
                },
                smith: { to: setLevel('Smithing', 10) },
            },
            { openBank: bank.openBank },
        );
        // the open before the leg is refused where the bot stands, so the read is made after the run
        let first = true;
        const r = await runRoute(defineRoute({ name: 'r', legs: prepped }), {
            ...deps,
            openBank: async stops =>
                first ? ((first = false), { unread: 'x', result: {} as never }) : deps.openBank!(stops),
        });
        expect(bank.opens()).toBe(1);
        expect(calls).toEqual(['run smith/haul', 'journal smith/haul', 'run smith', 'journal smith']);
        expect(r.stop.kind).toBe('complete');
    });

    test("a done leg run's until that hangs on the unread bank has it read after the run", async () => {
        const bank = toOre();
        const { deps, calls } = scripted(
            BASE.build(),
            { ore: { to: s => hauled(setLevel('Mining', 10)(s)) } },
            { openBank: bank.openBank, bankUnread: 'x' },
        );
        // unmet on the level before the run, so only the end of the run asks the bank
        const r = await runRoute(defineRoute({ name: 'r', legs: atLevel }), deps);
        expect(bank.opens()).toBe(1);
        expect(calls.slice(0, 2)).toEqual(['run ore', 'journal ore']);
        expect(r.stop.kind).toBe('complete');
    });

    test('a ran-out leg run with no bank to judge it stays failed and counted, the bank not opened', async () => {
        const ledger = memLedger();
        const bank = toOre();
        const once = () =>
            scripted(
                BASE.build(),
                // moved from the tile the bank was refused on, so an open would be tried
                { ore: { to: s => hauled(setLevel('Mining', 10)(s)), result: ranOut() } },
                { openBank: bank.openBank, failures: ledger.open(), bankUnread: 'x' },
            );
        const first = once();
        const r = await runRoute(defineRoute({ name: 'r', legs: atLevel }), first.deps);
        expect(bank.opens()).toBe(0);
        expect(r.stop).toMatchObject({ kind: 'leg-incomplete', leg: 'ore' });
        expect(r.stop.reason).toContain("with the leg's until unjudged");
        expect(r.stop.reason).toContain('bank not read (x): could not judge the until');
        expect(r.legs.map(l => l.status)).toEqual(['failed']);
        expect(first.calls.slice(0, 2)).toEqual(['run ore', 'journal ore']);
        expect(ledger.records.get('ore')?.count).toBe(1);
    });

    test('a ran-out prep run with no bank to judge it is prep-failed, saying so, then repeat-failure', async () => {
        const prepped: Leg[] = [
            {
                name: 'ore',
                plan: 'p',
                until: level('Smithing', 10),
                prep: [{ name: 'haul', plan: 'p', until: atLevel[0]!.until }],
            },
        ];
        const ledger = memLedger();
        // gains no XP, so the second identical failure repeats out
        const once = () =>
            runRoute(
                defineRoute({ name: 'r', legs: prepped }),
                scripted(
                    BASE.build(),
                    { 'ore/haul': { to: setLevel('Mining', 10), result: ranOut() } },
                    { failures: ledger.open(), bankUnread: 'x' },
                ).deps,
            );
        const first = await once();
        expect(first.stop).toMatchObject({ kind: 'prep-failed', leg: 'ore' });
        expect(first.stop.reason).toContain('bank not read (x): could not judge the until');
        const second = await once();
        expect(second.stop.kind).toBe('repeat-failure');
        expect(second.stop.reason).toContain('bank not read (x): could not judge the until');
    });

    test('a requires that hangs on the unread bank stops before anything acts', async () => {
        const gated: Leg[] = [{ name: 'mining', plan: 'p', until: level('Mining', 10), requires: { ore: oreBanked } }];
        const { deps, calls } = scripted(BASE.build(), {}, { bankUnread: 'x' });
        const r = await runRoute(defineRoute({ name: 'r', legs: gated }), deps);
        expect(calls).toEqual([]);
        expect(r.stop.reason).toContain('cannot judge leg "mining" requires "ore"');
    });

    test('the --until ticks running out during the open stop the route cap', async () => {
        const { deps, calls } = scripted(BASE.build(), {}, { openBank: cappedOpen });
        const r = await runRoute(route, { ...deps, from: 'ore' });
        expect(r.status).toBe('stopped');
        expect(r.stop).toMatchObject({ kind: 'cap', leg: 'ore', reason: 'reached 5 ticks' });
        expect(calls).toEqual([]);
    });

    test('any other failure of that open stops the route', async () => {
        const { deps, calls } = scripted(BASE.build(), { mining: { to: moved } }, { openBank: died, bankUnread: 'x' });
        const r = await runRoute(route, deps);
        expect(r.stop).toMatchObject({ kind: 'failed', leg: 'ore', reason: 'bank open: died' });
        expect(calls).not.toContain('run ore');
    });
});

describe('routeReadsBank', () => {
    test('true when a pending leg reads the bank, false when only met legs do', () => {
        const legs: Leg[] = [
            { name: 'ore', plan: 'p', until: v => (v.bank('Iron ore') ?? 0) >= 100 },
            { name: 'mining', plan: 'p', until: level('Mining', 10) },
        ];
        const route = defineRoute({ name: 'r', legs });
        expect(routeReadsBank(route, routeView(BASE.build(), null))).toBe(true);
        expect(routeReadsBank(route, routeView(BASE.build(), null), 'mining')).toBe(false);
    });

    test("a leg's enough reads the bank too", () => {
        const leg: Leg = { name: 'a', plan: 'p', until: level('Mining', 10), enough: v => banked(v) > 5 };
        expect(routeReadsBank(defineRoute({ name: 'r', legs: [leg] }), routeView(BASE.build(), null))).toBe(true);
    });

    test('a bank read through a helper is caught by evaluating the predicate', () => {
        const route = defineRoute({ name: 'r', legs: [{ name: 'a', plan: 'p', until: v => banked(v) > 5 }] });
        expect(routeReadsBank(route, routeView(BASE.build(), null))).toBe(true);
    });

    test('a bank read in a branch the recording never takes is caught by the source text', () => {
        const behind: Leg['until'][] = [
            v => v.level('Mining') === 99 && (v.bank('Iron ore') ?? 0) >= 5,
            v => !v.questStarted('cook') && (v.bank('Egg') ?? 0) > 0,
        ];
        for (const until of behind) {
            const route = defineRoute({ name: 'r', legs: [{ name: 'a', plan: 'p', until }] });
            expect(predicateReads(until).has('bank')).toBe(false);
            expect(routeReadsBank(route, routeView(BASE.build(), null))).toBe(true);
        }
    });
});

const attackOrCoins: Leg['until'] = v => v.level('Attack') >= 10 || (v.bank('Coins') ?? 0) >= 100;
const startOf = (legs: Leg[]) => nextLeg(legs, routeView(BASE.build(), null)).pending[0]!.name;

describe('a leg whose plan reads the bank itself (bankOnDemand)', () => {
    const fish: Leg = {
        name: 'fish',
        plan: 'chop-forever',
        bankOnDemand: v => v.level('Mining') >= 1,
        until: level('Mining', 10),
        prep: [{ name: 'kit', task: shopTask, until: v => v.level('Mining') >= 1 || (v.bank('Logs') ?? 0) > 0 }],
    };

    test('no bank is read before it, unless an earlier leg hangs on one', () => {
        const route = defineRoute({ name: 'r', legs: [fish] });
        expect(routeReadsBank(route, routeView(BASE.build(), null))).toBe(false);
        const earlier: Leg = { name: 'ore', plan: 'p', until: v => (v.bank('Iron ore') ?? 0) >= 100 };
        // not mid-way: the earlier leg is judged first
        const both = defineRoute({ name: 'r', legs: [earlier, { ...fish, bankOnDemand: () => false }] });
        expect(routeReadsBank(both, routeView(BASE.build(), null))).toBe(true);
        const midWay = defineRoute({ name: 'r', legs: [earlier, fish] });
        expect(routeReadsBank(midWay, routeView(BASE.build(), null), 'fish')).toBe(false);
        expect(routeReadsBank(midWay, routeView(BASE.build(), null))).toBe(false);
    });

    test('a leg passed over is not reported met, and its failure record refuses nothing', () => {
        const hangs: Leg = { name: 'ore', plan: 'chop-forever', until: v => (v.bank('Iron ore') ?? 0) >= 100 };
        const view = routeView(BASE.build(), null);
        expect(nextLeg([hangs, fish], view).skipped[0]!.reason).toBe('passed over: fish is mid-way, bank unread');
        const block = (row: string) =>
            repeatFailureBlock(defineRoute({ name: 'r', legs: [hangs, fish] }), view, {
                records: { [row]: chopFailure(2) },
                fingerprintOf: () => 'fp',
            });
        expect(block('ore')).toBeNull();
        expect(block('fish')?.leg).toBe('fish');
    });

    test('mid-way it is started at, past legs only the unread bank leaves open and never past an unmet one', () => {
        const hangs: Leg = { name: 'ore', plan: 'p', until: v => (v.bank('Iron ore') ?? 0) >= 100 };
        const unmet: Leg = { name: 'attack', plan: 'p', until: level('Attack', 99) };
        expect(startOf([hangs, fish])).toBe('fish');
        expect(startOf([hangs, unmet, fish])).toBe('ore');
        expect(startOf([hangs, { ...fish, bankOnDemand: () => false }])).toBe('ore');
    });

    test('the leg runs with the bank unread, and has it read only when an answer hangs on it', async () => {
        for (const [leg, opens] of [
            [fish, 0],
            [{ ...fish, requires: { logs: v => (v.bank('Logs') ?? 0) === 0 } }, 1],
        ] as [Leg, number][]) {
            let opened = 0;
            const { deps, calls } = scripted(
                BASE.build(),
                { fish: { to: setLevel('Mining', 10) } },
                {
                    openBank: async () => {
                        opened++;
                        return { bank: new Map(), result: {} as never };
                    },
                },
            );
            const r = await runRoute(defineRoute({ name: 'r', legs: [leg] }), deps);
            expect(r.stop.kind).toBe('complete');
            expect(calls).toContain('run fish');
            expect(opened).toBe(opens);
        }
    });

    test('after a leg ended in a dead end it goes on, the bank read once at most', async () => {
        const dead = planResult('failed', 'dead end "sold-out"', {
            code: 'plan-idle',
            ranOut: true,
            deadEnd: 'sold-out',
        });
        for (const [until, opens] of [
            [level('Attack', 10), 0],
            [attackOrCoins, 1],
        ] as [Leg['until'], number][]) {
            let opened = 0;
            const temple: Leg = { ...LEGS[0]!, until, deadEnds: ['sold-out'] };
            const { deps } = scripted(
                BASE.build(),
                { attack: { result: dead }, fish: { to: setLevel('Mining', 10) } },
                {
                    openBank: async () => {
                        opened++;
                        return { bank: new Map(), result: {} as never };
                    },
                },
            );
            const midWay = { ...fish, bankOnDemand: () => opened > 0 || until !== attackOrCoins };
            const r = await runRoute(defineRoute({ name: 'r', legs: [temple, midWay] }), deps);
            expect(r.legs.filter(l => l.status === 'done').map(l => l.leg)).toEqual(['attack', 'fish']);
            expect(opened).toBe(opens);
        }
    });
});

describe('routeWarnings', () => {
    test('a clean route passes', () => {
        const route = defineRoute({
            name: 'r',
            legs: [{ name: 'a', plan: 'chop-forever', until: level('Mining', 10) }],
        });
        expect(routeWarnings(route, resolve({ 'chop-forever': chopPlan() }))).toEqual([]);
    });

    test('warns on an until that reads only the pack', () => {
        const route = defineRoute({
            name: 'r',
            legs: [
                { name: 'natures', plan: 'chop-forever', until: v => v.inv('Nature rune') >= 100 },
                { name: 'mixed', plan: 'chop-forever', until: v => v.inv('Logs') + (v.bank('Logs') ?? 0) >= 100 },
                // the recording never takes the bank branch, the text shows it
                { name: 'hidden', plan: 'chop-forever', until: v => v.inv('Logs') === 7 && (v.bank('Logs') ?? 0) > 5 },
            ],
        });
        const w = routeWarnings(route, resolve({ 'chop-forever': chopPlan() }));
        expect(w).toHaveLength(1);
        expect(w[0]).toMatch(/^inv-until: leg "natures"/);
    });

    test('warns shadow-optimistic on a shop buy phase', () => {
        const buy = definePlan({
            name: 'buy-axe',
            phases: [phase(shopTask, { npc: 'Bob', buy: [{ item: 'Bronze axe', count: 1 }] })],
        });
        const route = defineRoute({
            name: 'r',
            legs: [{ name: 'axe', plan: 'buy-axe', until: v => v.worn('Bronze axe') > 0 }],
        });
        const w = routeWarnings(route, resolve({ 'buy-axe': buy }));
        expect(w.filter(x => x.startsWith('shadow-optimistic'))).toHaveLength(1);
    });

    test('warns on an unknown plan and on params that do not parse, and skips a skip leg', () => {
        const route = defineRoute({
            name: 'r',
            legs: [
                { name: 'gone', plan: 'no-such-plan', until: level('Mining', 10) },
                { name: 'errand', task: chop, params: { tree: 'oak' }, until: level('Mining', 10) },
                { name: 'later', until: () => false, skip: 'not written' },
            ],
        });
        const w = routeWarnings(route, resolve({}));
        expect(w.some(x => /^unknown-plan: leg "gone".*no-such-plan/.test(x))).toBe(true);
        expect(w.some(x => x.startsWith('bad-params: leg "errand"'))).toBe(true);
        expect(w.some(x => x.includes('later'))).toBe(false);
    });
});

describe('runRoute with the CLI journal (appendRunLine)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-journal-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    test("each leg's line is in the journal file before the next leg starts", async () => {
        const file = join(dir, 'journal.jsonl');
        const lines = () => readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
        const route = defineRoute({ name: 'r', legs: LEGS });
        /** The journal's line count as each leg starts. */
        const seenAtStart: Record<string, number> = {};
        const { deps } = scripted(BASE.build(), {
            attack: { to: setLevel('Attack', 10) },
            mining: { to: setLevel('Mining', 10) },
            smithing: { to: setLevel('Smithing', 10) },
        });
        const runLeg = deps.runLeg;
        const r = await runRoute(route, {
            ...deps,
            runLeg: lr => {
                seenAtStart[lr.leg.name] = (() => {
                    try {
                        return lines().length;
                    } catch {
                        return 0;
                    }
                })();
                return runLeg(lr);
            },
            appendJournal: (row, result) =>
                void appendRunLine(result, {
                    objective: 'r',
                    file,
                    command: `run-task tester --route r (leg ${row.leg})`,
                }),
        });
        expect(r.status).toBe('done');
        expect(seenAtStart).toEqual({ attack: 0, mining: 1, smithing: 2 });
        expect(lines().map(l => JSON.parse(l).command)).toEqual([
            'run-task tester --route r (leg attack)',
            'run-task tester --route r (leg mining)',
            'run-task tester --route r (leg smithing)',
        ]);
    });
});

const chopFailure = (count: number, planFingerprint = 'fp'): LegFailure => ({
    leg: 'a',
    phase: 'chop',
    reason: 'no log',
    count,
    planFingerprint,
    lastRunId: 'run',
});

describe('routeCheck', () => {
    const plans: Record<string, PlanDef> = {
        'attack-plan': definePlan({
            name: 'attack-plan',
            phases: [phase(chop, {})],
            requires: { 'Magic 5+': level('Magic', 5) },
            needs: [{ item: 'Bronze sword' }],
            kit: [{ item: 'Bronze axe' }],
        }),
        'mining-plan': chopPlan('mining-plan'),
    };
    const check = (legs: Leg[], state: BotWorldState, from?: string) =>
        routeCheck(defineRoute({ name: 'r', legs }), {
            bot: 'tester',
            state,
            plan: spec => plans[spec.plan!]!,
            shortOf: shortNeeds,
            ...(from !== undefined && { from }),
        });

    test("reports each pending leg's requires, needs and kit on the state now; the next leg decides the status", () => {
        const legs: Leg[] = [
            { name: 'met', plan: 'mining-plan', until: level('Mining', 1) },
            {
                name: 'attack',
                plan: 'attack-plan',
                until: level('Attack', 10),
                requires: { 'Smithing 1+': level('Smithing', 1) },
            },
            {
                name: 'later',
                plan: 'mining-plan',
                until: level('Mining', 10),
                requires: { 'Attack 60+': level('Attack', 60) },
            },
        ];
        const r = check(legs, BASE.build());
        expect(r).toMatchObject({ task: 'route:r', bot: 'tester', check: true, status: 'failed' });
        expect(r.legs).toEqual([
            { leg: 'met', plan: 'mining-plan', status: 'skipped', reason: 'until met' },
            {
                leg: 'attack',
                plan: 'attack-plan',
                status: 'pending',
                requires: { 'Magic 5+': false, 'Smithing 1+': true },
                needsShort: ['1 Bronze sword (held 0)'],
                kitShort: ['1 Bronze axe (held 0)'],
                ok: false,
            },
            {
                leg: 'later',
                plan: 'mining-plan',
                status: 'pending',
                requires: { 'Attack 60+': false },
                needsShort: [],
                kitShort: [],
                ok: false,
            },
        ]);
        // the next leg's gates hold: a later leg waiting on earlier legs does not fail the check
        const ready = check(legs, BASE.skill('Magic', 5).inv('Bronze sword', 1).build());
        expect(ready.status).toBe('done');
        expect(ready.legs[1]).toMatchObject({ ok: true, needsShort: [], kitShort: ['1 Bronze axe (held 0)'] });
    });

    test('a leg that reads the bank is reported bank unknown, never opened; --from starts the selection', () => {
        const legs: Leg[] = [
            { name: 'a', plan: 'mining-plan', until: level('Mining', 10) },
            {
                name: 'b',
                plan: 'mining-plan',
                until: level('Mining', 20),
                requires: { 'banked coins': v => (v.bank('Coins') ?? 0) >= 100 },
            },
        ];
        const r = check(legs, BASE.build(), 'b');
        expect(r.legs[0]).toEqual({ leg: 'a', plan: 'mining-plan', status: 'skipped', reason: 'before --from b' });
        expect(r.legs[1]).toMatchObject({ requires: { 'banked coins': 'bank unknown' }, bank: 'unknown', ok: true });
        expect(r.status).toBe('done');
    });

    test('an until that throws without the bank shows as unknown for its leg, taken as unmet; the check goes on', () => {
        const legs: Leg[] = [
            {
                name: 'banked',
                plan: 'mining-plan',
                until: v => (v.bank('Coins') as number).toFixed() === '100',
            },
            { name: 'b', plan: 'mining-plan', until: level('Mining', 20) },
        ];
        const r = check(legs, BASE.build());
        expect(r.legs[0]).toMatchObject({
            leg: 'banked',
            status: 'pending',
            until: expect.stringMatching(/^unknown: threw /),
            bank: 'unknown',
        });
        expect(r.legs[1]).toMatchObject({ leg: 'b', status: 'pending' });
        expect(r.legs[1]).not.toHaveProperty('until');
    });

    test('a leg the repeat-failure ledger blocks is reported blocked with its signature, and fails the check', () => {
        const legs: Leg[] = [
            { name: 'a', plan: 'mining-plan', until: level('Mining', 10) },
            { name: 'b', plan: 'mining-plan', until: level('Mining', 20) },
        ];
        const run = (failures: Record<string, LegFailure>) =>
            routeCheck(defineRoute({ name: 'r', legs }), {
                bot: 'tester',
                state: BASE.build(),
                plan: spec => plans[spec.plan!]!,
                shortOf: shortNeeds,
                failures,
                fingerprintOf: () => 'fp',
            });
        const blocked = run({ a: chopFailure(2) });
        expect(blocked.status).toBe('failed');
        expect(blocked.legs[0]).toMatchObject({
            leg: 'a',
            ok: true,
            blocked: 'repeat-failure',
            failure: { leg: 'a', phase: 'chop', reason: 'no log', count: 2 },
        });
        expect(blocked.legs[1]).not.toHaveProperty('blocked');
        // one failure, or two of a plan since changed, block nothing
        for (const failures of [{ a: chopFailure(1) }, { a: chopFailure(2, 'old') }]) {
            const r = run(failures);
            expect(r.status).toBe('done');
            expect(r.legs[0]).not.toHaveProperty('blocked');
        }
    });

    test('every leg met: nothing pending, done', () => {
        expect(check([{ name: 'a', plan: 'mining-plan', until: () => true }], BASE.build()).status).toBe('done');
    });
});

/** A status large and of changing size, so a write that is not atomic would be seen part-written. */
const bigStatus = (i: number): RouteStatusUpdate => ({
    route: 'r',
    leg: i,
    legName: 'x'.repeat(50_000 + (i % 7) * 20_000),
    status: 'running',
    startTick: i,
    updatedAtTick: i,
});

describe('runRoute status file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-status-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const legs: Leg[] = [
        LEGS[0]!,
        LEGS[1]!,
        { ...LEGS[2]!, prep: [{ name: 'ore', plan: 'ore-plan', until: v => v.level('Magic') >= 5 }] },
    ];

    test('each leg start and end is written, a leg end with the fingerprint of what later legs name', async () => {
        const route = defineRoute({ name: 'r', legs });
        const updates: RouteStatusUpdate[] = [];
        const file = join(dir, 'run', 'route-status.json');
        const { deps } = scripted(
            BASE.build(),
            {
                attack: { to: setLevel('Attack', 10) },
                mining: { to: setLevel('Mining', 10) },
                'smithing/ore': { to: setLevel('Magic', 5) },
                smithing: { to: setLevel('Smithing', 10) },
            },
            {
                writeStatus: s => {
                    updates.push(s);
                    writeRouteStatus(file, s);
                },
            },
        );
        const r = await runRoute(route, deps);
        expect(r.status).toBe('done');
        expect(r.warnings).toBeUndefined();
        expect(updates.map(u => [u.leg, u.legName, u.status, u.startTick, u.endTick, u.updatedAtTick])).toEqual([
            [0, 'attack', 'running', 100, undefined, 100],
            [0, 'attack', 'done', 100, 150, 150],
            [1, 'mining', 'running', 150, undefined, 150],
            [1, 'mining', 'done', 150, 200, 200],
            [2, 'smithing/ore', 'running', 200, undefined, 200],
            [2, 'smithing/ore', 'done', 200, 250, 250],
            [2, 'smithing', 'running', 250, undefined, 250],
            [2, 'smithing', 'done', 250, 300, 300],
        ]);
        expect(updates.every(u => u.route === 'r' && u.tickMs === 200)).toBe(true);
        // a leg end carries the later legs' levels as they stand; a start and a prep end carry none
        expect(updates.map(u => u.fingerprint?.levels)).toEqual([
            undefined,
            { Mining: 1, Smithing: 1, Magic: 1 },
            undefined,
            { Smithing: 1, Magic: 1 },
            undefined,
            undefined,
            undefined,
            {},
        ]);
        const written = JSON.parse(readFileSync(file, 'utf8'));
        expect(written).toEqual({ ...updates.at(-1), pid: process.pid, updatedAt: expect.any(String) });
        // wall-clock time of the write, so a reader can tell a stale `running` from a live one
        expect(Math.abs(Date.parse(written.updatedAt) - Date.now())).toBeLessThan(60_000);

        // the route's end replaces the leg's status, keeping the last leg (and its fingerprint) under it
        writeRouteStatus(file, routeEndStatus(r, updates.at(-1)!));
        expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
            route: 'r',
            routeEnded: 'complete',
            routeStatus: 'done',
            stopLeg: null,
            reason: 'every leg done or skipped',
            tickMs: 200,
            lastLeg: updates.at(-1),
            pid: process.pid,
            updatedAt: expect.any(String),
        });
    });

    test('a killed route ends its status killed, naming the leg in progress', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        let soFar: Parameters<NonNullable<RouteDeps['onKillable']>>[0] | null = null;
        let last: RouteStatusUpdate | null = null;
        const { deps } = scripted(
            BASE.build(),
            { attack: { to: setLevel('Attack', 10) } },
            {
                onKillable: f => {
                    soFar = f;
                },
                writeStatus: s => {
                    last = s;
                },
                runLeg: async lr => {
                    // the signal lands while the first leg runs: the kill path prints the route so far
                    const killed = soFar!('killed by SIGINT', {
                        run: lr,
                        result: planResult('failed', 'killed by SIGINT'),
                    });
                    expect(routeEndStatus(killed, last)).toMatchObject({
                        routeEnded: 'killed',
                        routeStatus: 'stopped',
                        stopLeg: 'attack',
                        reason: 'killed by SIGINT',
                        lastLeg: { legName: 'attack', status: 'running' },
                    });
                    return planResult('done', 'plan until met');
                },
            },
        );
        await runRoute(route, deps);
        expect(soFar).not.toBeNull();
    });

    test('a status write that fails is one warning and the route goes on', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        // a file where the directory should be: the write fails whoever runs the test
        const blocker = join(dir, 'blocker');
        writeFileSync(blocker, '');
        const { deps } = scripted(
            BASE.build(),
            {
                attack: { to: setLevel('Attack', 10) },
                mining: { to: setLevel('Mining', 10) },
                smithing: { to: setLevel('Smithing', 10) },
            },
            { writeStatus: s => writeRouteStatus(join(blocker, 'route-status.json'), s) },
        );
        const r = await runRoute(route, deps);
        expect(r.status).toBe('done');
        expect(r.legs.map(l => l.status)).toEqual(['done', 'done', 'done']);
        expect(r.warnings).toEqual([expect.stringMatching(/^attack: route status not written: E/)]);
    });

    test('the writer renames a temp file in the same directory over the file, so a reader never sees part of one', async () => {
        const file = join(dir, 'atomic', 'route-status.json');
        expect(routeStatusTemp(file)).not.toBe(file);
        // a temp file a crashed writer left is overwritten, not piled up beside the file
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(routeStatusTemp(file), '{"part');
        writeRouteStatus(file, bigStatus(0));
        expect(readdirSync(dirname(file))).toEqual(['route-status.json']);
        expect(dirname(routeStatusTemp(file))).toBe(dirname(file));
        expect(routeStatusPath('bob').endsWith(join('conductor', 'runs', 'bob', 'route-status.json'))).toBe(true);
        writeRouteStatus(file, bigStatus(0));
        const reader = Bun.spawn(
            [
                process.execPath,
                '-e',
                `const fs = require('node:fs'); let reads = 0, bad = 0;
                 for (const end = Date.now() + 1500; Date.now() < end; reads++)
                     try { JSON.parse(fs.readFileSync(process.argv[1], 'utf8')); } catch { bad++; }
                 console.log(JSON.stringify({ reads, bad }));`,
                file,
            ],
            { stdout: 'pipe' },
        );
        for (let i = 1; reader.exitCode === null; i++) {
            writeRouteStatus(file, bigStatus(i));
            if (i % 20 === 0) await Bun.sleep(0);
        }
        const out = JSON.parse(await new Response(reader.stdout).text()) as { reads: number; bad: number };
        expect(out.reads).toBeGreaterThan(0);
        expect(out.bad).toBe(0);
    });
});

/** A ledger over a map, as the file would keep it across processes; `sets` records each write. */
function memLedger(start: Record<string, LegFailure> = {}) {
    const records = new Map(Object.entries(start));
    const sets: [string, LegFailure | null][] = [];
    /** A ledger as a new process reads it now. */
    const open = (): FailureLedger => ({
        records: Object.fromEntries(records),
        set(row, rec) {
            sets.push([row, rec]);
            if (rec) records.set(row, rec);
            else records.delete(row);
        },
    });
    return { open, records, sets };
}

/** A failed plan whose last phase run is `phase`. */
const failedIn = (phaseName: string, reason: string, extra: Partial<PlanResult> = {}) =>
    planResult('failed', reason, {
        runId: `run-${phaseName}`,
        recent: [{ phase: phaseName, runId: 'p', logFile: '/p', status: 'failed', reason }],
        ...extra,
    });

const stuckIn = () => failedIn('fight', 'no progress', { status: 'stuck' });

describe('runRoute repeat failures', () => {
    const route = defineRoute({ name: 'r', legs: LEGS });
    /** One process: runs the route on a fresh state with the ledger as the file holds it now. */
    const rerun = (
        ledger: ReturnType<typeof memLedger>,
        attack: PlanResult,
        over: Partial<RouteDeps> = {},
        fp = 'fp1',
    ) => {
        const s = scripted(
            BASE.build(),
            { attack: { result: attack } },
            { failures: ledger.open(), fingerprintOf: () => fp, ...over },
        );
        return runRoute(route, s.deps).then(r => ({ r, calls: s.calls }));
    };

    test('the first failure stops failed with count 1; the identical second stops repeat-failure with count 2', async () => {
        const ledger = memLedger();
        const first = await rerun(ledger, failedIn('fight', 'fight: no food left after 120 ticks'));
        expect(first.r.stop).toMatchObject({ kind: 'failed', leg: 'attack', resume: 'rerun the same command' });
        expect(ledger.records.get('attack')).toMatchObject({
            leg: 'attack',
            phase: 'fight',
            reason: 'fight: no food left after # ticks',
            count: 1,
            planFingerprint: 'fp1',
            lastRunId: 'run-fight',
        });
        const second = await rerun(ledger, failedIn('fight', 'fight: no food left after 95 ticks'));
        expect(second.r.status).toBe('failed');
        expect(second.r.stop.kind).toBe('repeat-failure');
        expect(second.r.stop.leg).toBe('attack');
        expect(second.r.stop.reason).toBe(
            'leg attack failed the same way 2 times in a row (fight: fight: no food left after 95 ticks); fix the plan or task and rerun, or pass --retry',
        );
        expect(second.r.stop.resume).toContain('do not rerun the same command unchanged');
        // the run itself is reported as any failed run: its row, journal line and epilogue
        expect(second.calls).toEqual(['run attack', 'journal attack', 'epilogue run-fight']);
        expect(ledger.records.get('attack')!.count).toBe(2);
    });

    test('digit runs do not tell two failures apart', async () => {
        expect(failureReason('needs 12 logs (held 3)')).toBe(failureReason('needs 12 logs (held 7)'));
        const ledger = memLedger();
        await rerun(ledger, failedIn('chop', 'needs 12 logs (held 3)'));
        expect((await rerun(ledger, failedIn('chop', 'needs 12 logs (held 7)'))).r.stop.kind).toBe('repeat-failure');
    });

    test.each([
        ['a different reason', failedIn('fight', 'fight: out of runes')],
        ['a different phase', failedIn('bank', 'fight: no food left')],
        ['a plan end code in place of the phase', failedIn('fight', 'fight: no food left', { code: 'plan-needs' })],
    ])('%s starts the count again at 1', async (_, second) => {
        const ledger = memLedger();
        await rerun(ledger, failedIn('fight', 'fight: no food left'));
        const r = (await rerun(ledger, second)).r;
        expect(r.stop.kind).toBe('failed');
        expect(ledger.records.get('attack')!.count).toBe(1);
    });

    test('a changed plan fingerprint gives the leg a fresh try, its count reset', async () => {
        const ledger = memLedger();
        await rerun(ledger, failedIn('fight', 'no food'));
        await rerun(ledger, failedIn('fight', 'no food'));
        // the fix: the blocked leg runs again, and its identical failure counts from 1
        const fixed = await rerun(ledger, failedIn('fight', 'no food'), {}, 'fp2');
        expect(fixed.calls[0]).toBe('run attack');
        expect(fixed.r.stop.kind).toBe('failed');
        expect(ledger.records.get('attack')).toMatchObject({ count: 1, planFingerprint: 'fp2' });
    });

    test('a leg that ends done clears its record', async () => {
        const ledger = memLedger();
        await rerun(ledger, failedIn('fight', 'no food'));
        const s = scripted(
            BASE.build(),
            { attack: { to: setLevel('Attack', 10) } },
            { failures: ledger.open(), fingerprintOf: () => 'fp1', stops: [] },
        );
        await runRoute(route, s.deps);
        expect(ledger.records.has('attack')).toBe(false);
    });

    test('a rerun of a blocked leg is refused before anything acts: no row, no journal line, no write', async () => {
        const ledger = memLedger();
        await rerun(ledger, failedIn('fight', 'no food'));
        await rerun(ledger, failedIn('fight', 'no food'));
        const writes = ledger.sets.length;
        let reads = 0;
        const s = scripted(BASE.build(), {}, { failures: ledger.open(), fingerprintOf: () => 'fp1' });
        const read = s.deps.readState;
        const before = s.state();
        const r = await runRoute(route, { ...s.deps, readState: () => (reads++, read()) });
        expect(r.stop).toMatchObject({
            kind: 'repeat-failure',
            leg: 'attack',
            reason: 'leg attack failed the same way 2 times in a row (fight: no food); fix the plan or task and rerun, or pass --retry',
        });
        expect(r.stop.resume).toContain('--retry');
        expect(r.status).toBe('failed');
        expect(r.legs).toEqual([]);
        expect(s.calls).toEqual([]);
        expect(s.state()).toBe(before);
        expect(reads).toBe(1);
        expect(ledger.sets.length).toBe(writes);
    });

    test('--retry runs a blocked leg, its count reset to 0 first', async () => {
        const ledger = memLedger();
        await rerun(ledger, failedIn('fight', 'no food'));
        await rerun(ledger, failedIn('fight', 'no food'));
        const r = await rerun(ledger, failedIn('fight', 'no food'), { retry: true });
        expect(ledger.sets.at(-2)).toEqual(['attack', expect.objectContaining({ count: 0 })]);
        expect(r.calls[0]).toBe('run attack');
        expect(r.r.stop.kind).toBe('failed');
        expect(ledger.records.get('attack')!.count).toBe(1);
    });

    test('a failing run that gained XP made progress: its count starts again at 1', async () => {
        const ledger = memLedger();
        await rerun(ledger, failedIn('fight', 'no food'));
        const r = await rerun(ledger, failedIn('fight', 'no food', { xpGained: { Attack: 400 } }));
        expect(r.r.stop.kind).toBe('failed');
        expect(ledger.records.get('attack')).toMatchObject({ count: 1, progressedRuns: 1 });
        // a run with no XP after it is the second unproductive one: the pair still stops
        expect((await rerun(ledger, failedIn('fight', 'no food'))).r.stop.kind).toBe('repeat-failure');
    });

    test('identical failures that each gain XP stop at PROGRESS_CEILING, and the rerun is refused', async () => {
        const ledger = memLedger();
        const gaining = () => failedIn('fight', 'no food', { xpGained: { Attack: 1 } });
        for (let i = 1; i < PROGRESS_CEILING; i++) expect((await rerun(ledger, gaining())).r.stop.kind).toBe('failed');
        const last = (await rerun(ledger, gaining())).r;
        expect(last.stop.kind).toBe('repeat-failure');
        expect(last.stop.reason).toBe(
            `leg attack failed the same way ${PROGRESS_CEILING} times in a row, gaining XP each time (fight: no food); fix the plan or task and rerun, or pass --retry`,
        );
        expect(ledger.records.get('attack')).toMatchObject({ count: 1, progressedRuns: PROGRESS_CEILING });
        const refused = await rerun(ledger, gaining());
        expect(refused.calls).toEqual([]);
        expect(refused.r.stop.kind).toBe('repeat-failure');
        // --retry resets both counters
        await rerun(ledger, gaining(), { retry: true });
        expect(ledger.records.get('attack')).toMatchObject({ count: 1, progressedRuns: 1 });
        // another signature starts the ceiling again
        await rerun(ledger, failedIn('fight', 'out of runes', { xpGained: { Attack: 1 } }));
        expect(ledger.records.get('attack')).toMatchObject({ count: 1, progressedRuns: 1 });
    });

    test('a repeated stuck leg stops repeat-failure with its status stuck', async () => {
        const ledger = memLedger();
        await rerun(ledger, stuckIn());
        const r = (await rerun(ledger, stuckIn())).r;
        expect(r.stop.kind).toBe('repeat-failure');
        expect(r.status).toBe('stuck');
    });

    test('a blocked leg whose requires are now unmet reports requires-unmet, the more actionable stop', async () => {
        const gated = defineRoute({
            name: 'r',
            legs: [{ ...LEGS[0]!, requires: { 'Magic 5+': level('Magic', 5) } }],
        });
        const ledger = memLedger({ attack: { ...chopFailure(2, 'fp1'), leg: 'attack' } });
        const s = scripted(BASE.build(), {}, { failures: ledger.open(), fingerprintOf: () => 'fp1' });
        const r = await runRoute(gated, s.deps);
        expect(r.stop).toMatchObject({ kind: 'requires-unmet', leg: 'attack' });
        expect(s.calls).toEqual([]);
        expect(ledger.sets).toEqual([]);
    });

    test('a kill and a cap never count', async () => {
        const ledger = memLedger();
        let killed = false;
        const s = scripted(
            BASE.build(),
            {},
            {
                failures: ledger.open(),
                killed: () => killed,
                runLeg: async () => {
                    killed = true;
                    return failedIn('fight', 'killed');
                },
            },
        );
        await runRoute(route, s.deps);
        expect(ledger.sets).toEqual([]);

        const capped = defineRoute({ name: 'r', legs: [{ ...LEGS[0]!, maxTicks: 100 }] });
        const cap = `reached ${describeStop({ kind: 'ticks', ticks: 100 })}`;
        const c = scripted(BASE.build(), { attack: { result: failedIn('fight', cap) } }, { failures: ledger.open() });
        expect((await runRoute(capped, c.deps)).stop.kind).toBe('failed');
        expect(ledger.sets).toEqual([]);
    });

    test("a prep's failures are kept under <leg>/<prep>, and block the leg's rerun", async () => {
        const prepped = defineRoute({
            name: 'r',
            legs: [{ ...LEGS[0]!, prep: [{ name: 'kit', plan: 'kit-plan', until: () => false }] }],
        });
        const ledger = memLedger();
        const runOnce = async () => {
            const s = scripted(
                BASE.build(),
                { 'attack/kit': { result: failedIn('buy', 'plan-kit', { code: 'plan-kit' }) } },
                { failures: ledger.open() },
            );
            return { r: await runRoute(prepped, s.deps), calls: s.calls };
        };
        expect((await runOnce()).r.stop.kind).toBe('prep-failed');
        expect(ledger.records.get('attack/kit')).toMatchObject({ phase: 'plan-kit', count: 1, planFingerprint: '' });
        expect((await runOnce()).r.stop).toMatchObject({ kind: 'repeat-failure', leg: 'attack', code: 'plan-kit' });
        const third = await runOnce();
        expect(third.calls).toEqual([]);
        expect(third.r.stop.reason).toContain('leg attack/kit failed the same way 2 times');
    });

    describe('a prep that ends done with its until unmet', () => {
        const prepped = defineRoute({
            name: 'r',
            legs: [
                {
                    ...LEGS[0]!,
                    prep: [
                        {
                            name: 'kit',
                            plan: 'kit-plan',
                            until: (v: { inv(item: string): number }) => v.inv('Logs') >= 9,
                        },
                    ],
                },
            ],
        });
        const runOnce = async (ledger: ReturnType<typeof memLedger>, held: number) => {
            const s = scripted(
                BASE.inv('Logs', held).build(),
                {
                    'attack/kit': { result: planResult('done', 'nothing left to do') },
                    attack: { to: setLevel('Attack', 10) },
                    mining: { to: setLevel('Mining', 10) },
                    smithing: { to: setLevel('Smithing', 10) },
                },
                { failures: ledger.open() },
            );
            return { r: await runRoute(prepped, s.deps), calls: s.calls };
        };

        test('twice with nothing changed stops repeat-failure, naming the condition and the pack', async () => {
            const ledger = memLedger();
            const first = await runOnce(ledger, 2);
            expect(first.r.stop).toMatchObject({ kind: 'prep-failed', leg: 'attack' });
            expect(first.r.stop.reason).toContain("inv('Logs') = 2");
            expect(first.r.stop.reason).toContain('holds 2 Logs');
            const second = await runOnce(ledger, 2);
            expect(second.r.stop).toMatchObject({ kind: 'repeat-failure', leg: 'attack' });
            expect(second.r.stop.reason).toContain('leg attack/kit failed the same way 2 times in a row');
            expect(second.r.stop.reason).toMatch(/inv\(.Logs.\) >= 9/);
            expect(second.r.stop.reason).toContain('holds 2 Logs');
            const third = await runOnce(ledger, 2);
            expect(third.calls).toEqual([]);
            expect(third.r.stop.reason).toContain('holds 2 Logs');
        });

        test('with the pack changed between the two tries is progress, up to the ceiling', async () => {
            const ledger = memLedger();
            for (let i = 1; i <= PROGRESS_CEILING; i++) {
                const { r } = await runOnce(ledger, i);
                expect(r.stop.kind).toBe('prep-failed');
                expect(ledger.records.get('attack/kit')).toMatchObject({ count: 1, progressedRuns: i - 1 });
            }
            const { r } = await runOnce(ledger, 8);
            expect(r.stop.kind).toBe('repeat-failure');
            expect(r.stop.reason).toContain('what its until reads changing each time');
        });

        // c5time5's loop: it mined one ore, ran out of work, gained XP, and the pack was cleared before the rerun
        test('a run out of work short of it repeats too, the XP it gained aside', async () => {
            const ledger = memLedger();
            const result = planResult('failed', 'nothing left to do', {
                code: 'plan-idle',
                ranOut: true,
                xpGained: { Mining: 35 },
            });
            const once = () => {
                const s = scripted(BASE.build(), { 'attack/kit': { result } }, { failures: ledger.open() });
                return runRoute(prepped, s.deps);
            };
            expect((await once()).stop).toMatchObject({ kind: 'prep-failed', code: 'plan-idle' });
            const second = await once();
            expect(second.stop).toMatchObject({ kind: 'repeat-failure', leg: 'attack' });
            expect(second.stop.reason).toContain('holds nothing');
        });

        test('XP in a skill its until reads the level of is progress', async () => {
            const levelled = defineRoute({
                name: 'r',
                legs: [{ ...LEGS[0]!, prep: [{ name: 'kit', plan: 'kit-plan', until: level('Mining', 10) }] }],
            });
            const ledger = memLedger();
            const once = (xp: number) => {
                const s = scripted(
                    BASE.skill('Mining', 5, xp).build(),
                    { 'attack/kit': { result: planResult('done', 'nothing left to do') } },
                    { failures: ledger.open() },
                );
                return runRoute(levelled, s.deps);
            };
            await once(500);
            expect((await once(600)).stop.kind).toBe('prep-failed');
            expect((await once(600)).stop.kind).toBe('repeat-failure');
        });

        test('a capped run leaves the record as it was', async () => {
            const capped = defineRoute({
                name: 'r',
                legs: [{ ...LEGS[0]!, prep: [{ ...prepped.legs[0]!.prep![0]!, maxTicks: 100 }] }],
            });
            const ledger = memLedger();
            const once = (reason: string) => {
                const s = scripted(
                    BASE.build(),
                    { 'attack/kit': { result: planResult('done', reason) } },
                    { failures: ledger.open() },
                );
                return runRoute(capped, s.deps);
            };
            await once('nothing left to do');
            const before = ledger.records.get('attack/kit');
            expect((await once(`reached ${describeStop({ kind: 'ticks', ticks: 100 })}`)).stop.kind).toBe('cap');
            expect(ledger.records.get('attack/kit')).toEqual(before!);
        });

        test('its record is cleared once the until is met', async () => {
            const ledger = memLedger();
            await runOnce(ledger, 2);
            expect(ledger.records.has('attack/kit')).toBe(true);
            await runOnce(ledger, 9);
            expect(ledger.records.has('attack/kit')).toBe(false);
        });
    });

    test('a ledger that cannot be read or written is a warning, never the route failing', async () => {
        const s = scripted(
            BASE.build(),
            {
                attack: { to: setLevel('Attack', 10) },
                mining: { to: setLevel('Mining', 10) },
                smithing: { to: setLevel('Smithing', 10) },
            },
            {
                failures: {
                    records: {
                        attack: {
                            leg: 'attack',
                            phase: 'p',
                            reason: 'r',
                            count: 1,
                            planFingerprint: '',
                            lastRunId: null,
                        },
                    },
                    readWarning: 'bad JSON',
                    set: () => {
                        throw new Error('EACCES');
                    },
                },
            },
        );
        const r = await runRoute(route, s.deps);
        expect(r.status).toBe('done');
        expect(r.warnings).toEqual(['route failures not read: bad JSON', 'attack: route failures not written: EACCES']);
    });
});

const coinsBanked = (n: number) => (v: { bank(i: string): number | undefined }) => (v.bank('Coins') ?? 0) >= n;

describe('repeatFailureBlock', () => {
    const blocked = { b: { ...chopFailure(2), leg: 'b' } };
    const block = (legs: Leg[], o: { bank?: Map<string, number>; from?: string } = {}) =>
        repeatFailureBlock(defineRoute({ name: 'r', legs }), routeView(BASE.build(), o.bank ?? null), {
            ...(o.from !== undefined && { from: o.from }),
            records: blocked,
            fingerprintOf: () => 'fp',
        });

    test('without the bank, a blocked leg whose until reads the bank is refused: the CLI checks before its bank open', () => {
        const legs: Leg[] = [
            { name: 'a', plan: 'p', until: level('Attack', 1) },
            { name: 'b', plan: 'p', until: coinsBanked(100) },
        ];
        expect(block(legs)).toEqual({ leg: 'b', rows: [{ row: 'b', rec: blocked.b }] });
        expect(repeatBlockReason(block(legs)!)).toBe(
            'leg b failed the same way 2 times in a row (chop: no log); fix the plan or task and rerun, or pass --retry',
        );
        // with the bank read, its until holds: nothing pending is blocked
        expect(block(legs, { bank: new Map([['Coins', 100]]) })).toBeNull();
    });

    test('an unblocked leg the bank decides ends the search; a leg before --from is not looked at', () => {
        const legs: Leg[] = [
            { name: 'a', plan: 'p', until: coinsBanked(100) },
            { name: 'b', plan: 'p', until: () => false },
        ];
        expect(block(legs)).toBeNull();
        expect(block(legs, { from: 'b' })).toMatchObject({ leg: 'b' });
        expect(block(legs, { from: 'nope' })).toBeNull();
    });

    test('the refusal before runRoute is the RESULT runRoute gives: no rows, no ticks', async () => {
        const legs: Leg[] = [{ name: 'b', plan: 'p', until: () => false }];
        const route = defineRoute({ name: 'r', legs });
        const pre = repeatRefusal(route, 'tester', block(legs)!, { tickMs: 200 });
        const s = scripted(
            BASE.build(),
            {},
            { failures: { records: blocked, set: () => {} }, fingerprintOf: () => 'fp' },
        );
        expect(await runRoute(route, s.deps)).toEqual(pre);
    });
});

describe('runRoute on a shadow run', () => {
    const SHADOW_LEGS: Leg[] = [
        { name: 'attack', plan: 'attack-plan', until: level('Attack', 10), shadow: 'skip' },
        { name: 'mining', plan: 'mining-plan', until: level('Mining', 10), shadow: { capTicks: 300 } },
        { name: 'smithing', plan: 'smithing-plan', until: level('Smithing', 10) },
    ];

    test('runs one leg and stops shadow-leg where the next would start; its row keeps the stateAge p95', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const { deps, calls } = scripted(
            BASE.build(),
            {
                attack: {
                    to: setLevel('Attack', 10),
                    result: { ...planResult('done', 'plan until met'), stateAgeP95: 40 } as PlanResult,
                },
            },
            { shadow: true },
        );
        const r = await runRoute(route, deps);
        expect(r.stop).toMatchObject({ kind: 'shadow-leg', leg: 'mining' });
        expect(r.status).toBe('done');
        expect(calls).toEqual(['run attack', 'journal attack']);
        expect(r.legs.map(l => [l.leg, l.status, l.stateAgeP95])).toEqual([['attack', 'done', 40]]);
    });

    test("skips a `shadow: 'skip'` leg with its reason, and stops at the leg after the one it ran", async () => {
        const route = defineRoute({ name: 'r', legs: SHADOW_LEGS });
        const { deps, calls } = scripted(BASE.build(), { mining: { to: setLevel('Mining', 10) } }, { shadow: true });
        const r = await runRoute(route, deps);
        expect(r.legs.map(l => [l.leg, l.status, l.reason])).toEqual([
            ['attack', 'skipped', 'shadow skip'],
            ['mining', 'done', 'plan until met'],
        ]);
        expect(r.stop).toMatchObject({ kind: 'shadow-leg', leg: 'smithing' });
        expect(calls).toEqual(['run mining', 'journal mining']);
    });

    test('a capTicks leg gets its ticks stop; ended there with its until unmet it stops shadow-cap, no failure', async () => {
        const route = defineRoute({ name: 'r', legs: SHADOW_LEGS });
        const stops: StopCondition[][] = [];
        const { deps } = scripted(
            BASE.skill('Attack', 10).build(),
            { mining: { result: planResult('done', 'reached 300 ticks') } },
            {
                shadow: true,
                runLeg: async lr => {
                    stops.push(lr.stops);
                    return planResult('done', 'reached 300 ticks');
                },
            },
        );
        const r = await runRoute(route, deps);
        expect(stops).toEqual([[{ kind: 'ticks', ticks: 300 }]]);
        expect(r.stop).toMatchObject({ kind: 'shadow-cap', leg: 'mining', reason: 'shadow cap: reached 300 ticks' });
        expect(r.status).toBe('stopped');
    });

    test('a capTicks leg whose until is met by its end goes on as any leg', async () => {
        const route = defineRoute({ name: 'r', legs: SHADOW_LEGS });
        const { deps } = scripted(
            BASE.skill('Attack', 10).build(),
            { mining: { to: setLevel('Mining', 10), result: planResult('done', 'reached 300 ticks') } },
            { shadow: true },
        );
        const r = await runRoute(route, deps);
        expect(r.stop).toMatchObject({ kind: 'shadow-leg', leg: 'smithing' });
    });

    test('a main run ignores the shadow field: every leg runs, uncapped', async () => {
        const route = defineRoute({ name: 'r', legs: SHADOW_LEGS });
        const stops: StopCondition[][] = [];
        const { deps } = scripted(
            BASE.build(),
            {},
            {
                runLeg: async lr => {
                    stops.push(lr.stops);
                    return planResult('done', 'plan until met');
                },
                readState: () => BASE.skill('Attack', 1).build(),
            },
        );
        const r = await runRoute(route, deps);
        // the attack leg ran (not skipped) with no cap; its until stays unmet, so the route stops there
        expect(stops).toEqual([[]]);
        expect(r.stop).toMatchObject({ kind: 'leg-incomplete', leg: 'attack' });
    });
});

describe('runRoute: the leg-boundary save hook and a stall digest', () => {
    test('saveBefore runs once at each leg start that runs (not for a met or skipped leg, nor a prep)', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const saved: string[] = [];
        const { deps, calls } = scripted(
            BASE.skill('Attack', 10).build(),
            { mining: { to: setLevel('Mining', 10) }, smithing: { to: setLevel('Smithing', 10) } },
            {
                saveBefore: (leg, index) => {
                    saved.push(`${leg}#${index}`);
                    calls.push(`save ${leg}`);
                },
            },
        );
        await runRoute(route, deps);
        expect(saved).toEqual(['mining#1', 'smithing#2']);
        // the save is taken before the leg's own run
        expect(calls.indexOf('save mining')).toBeLessThan(calls.indexOf('run mining'));
    });

    test('a shadow run saves the boundary of the leg it runs, and not the one it stops before', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const saved: string[] = [];
        const { deps } = scripted(
            BASE.build(),
            { attack: { to: setLevel('Attack', 10) } },
            { shadow: true, saveBefore: leg => void saved.push(leg) },
        );
        await runRoute(route, deps);
        expect(saved).toEqual(['attack']);
    });

    test('after one failed save the route stops saving: no later boundary pays the engine timeout', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        let calls = 0;
        const { deps } = scripted(
            BASE.skill('Attack', 10).build(),
            { mining: { to: setLevel('Mining', 10) }, smithing: { to: setLevel('Smithing', 10) } },
            {
                saveBefore: () => {
                    calls++;
                    throw new Error('engine gone');
                },
            },
        );
        const r = await runRoute(route, deps);
        expect(r.status).toBe('done');
        expect(calls).toBe(1);
        expect(r.warnings).toHaveLength(1);
    });

    test('a kill that lands during the save stops the route before the leg runs', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        let killed = false;
        const { deps, calls } = scripted(
            BASE.build(),
            { attack: { to: setLevel('Attack', 10) } },
            {
                killed: () => killed,
                saveBefore: async () => {
                    killed = true;
                },
            },
        );
        const r = await runRoute(route, deps);
        expect(r.stop).toMatchObject({ kind: 'killed', leg: 'attack' });
        expect(calls).not.toContain('run attack');
    });

    test('a save that throws is one warning and the route goes on', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const { deps } = scripted(
            BASE.skill('Attack', 10).skill('Mining', 10).build(),
            { smithing: { to: setLevel('Smithing', 10) } },
            {
                saveBefore: () => {
                    throw new Error('engine gone');
                },
            },
        );
        const r = await runRoute(route, deps);
        expect(r.status).toBe('done');
        expect(r.warnings).toEqual(['smithing: before-leg save not taken: engine gone']);
    });

    test('a stall (a plan done with the leg unmet) carries the ground items in view and the pack; a failure carries none', async () => {
        const route = defineRoute({ name: 'r', legs: LEGS });
        const start = BASE.skill('Attack', 10).ground('Logs', 3200, 3200).inv('Logs', 2).build();
        const stalled = scripted(start, { mining: { result: planResult('done', 'ran out of ticks') } });
        const r = await runRoute(route, stalled.deps);
        expect(r.stop.kind).toBe('leg-incomplete');
        expect(r.digest?.ground.map(g => [g.name, g.distance, g.reachable])).toEqual([
            ['Logs', expect.any(Number), true],
        ]);
        expect(r.digest?.pack).toEqual(['Logs', 'Logs']);
        expect(r.digest?.packFree).toBe(26);
        const failed = scripted(start, { mining: { result: planResult('failed', 'no ore') } });
        const f = await runRoute(route, failed.deps);
        expect(f.stop.kind).toBe('failed');
        expect(f.digest).toBeUndefined();
    });
});
