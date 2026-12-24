// The plan's result and its log (lib/plan/result.ts).
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { send, wait } from '../../../core/op';
import { definePlan, phase, type PlanView, planParams, type PlanResult } from '../../../lib/plan';
import { OTHERS_THERE } from '../../../lib/lost';
import { PLAN_SETTLE_TICKS } from '../../../lib/plan/settle';
import { defineTask } from '../../../lib/task';
import { TICK_MS } from '../../../lib/util';
import { act } from '../../core/fixtures';
import { chop, train, watch, scripted, plan, sim, chopBurn, killable } from './tasks';

describe('the result and the plan log', () => {
    test('totals run from the first state to the last, by phase, with a compact summary', async () => {
        const r = await sim(chopBurn(v => v.runs('chop') >= 2));
        // The plan's duration ends where it ended, not after the ticks it then reads for late XP.
        const ticks = r.driver.state().tick - PLAN_SETTLE_TICKS;
        expect(r.result).toEqual({
            ran: {},
            task: 'plan:test-plan',
            bot: 'tester',
            runId: 'plan-1',
            status: 'done',
            reason: 'plan until met',
            params: {
                plan: 'test-plan',
                phases: [
                    { phase: 'burn', task: 'burn', params: {} },
                    { phase: 'chop', task: 'chop', params: { tree: 'tree' } },
                ],
            },
            durationMs: ticks * TICK_MS,
            loops: 3,
            stepRuns: { burn: 1, chop: 2 },
            lastStep: 'chop',
            xpGained: { Woodcutting: 200, Firemaking: 160 },
            levelsGained: {},
            inventoryDelta: { Logs: 4 },
            finalPos: { x: 3222, z: 3218, level: 0 },
            hp: { current: 10, max: 10 },
            inCombat: false,
            screenshots: [],
            logFile: '/logs/plan-1.ndjson',
            phases: [
                {
                    phase: 'burn',
                    task: 'burn',
                    runs: 1,
                    statuses: { done: 1 },
                    durationMs: r.runs[1]!.result.durationMs,
                    ticks: 4,
                    timeShare: { work: 4, travel: 0, bank: 0, idle: 0 },
                    xpGained: { Firemaking: 160 },
                    lastReason: 'out: no logs left',
                },
                {
                    phase: 'chop',
                    task: 'chop',
                    runs: 2,
                    statuses: { done: 2 },
                    durationMs: r.runs[0]!.result.durationMs + r.runs[2]!.result.durationMs,
                    ticks: 8,
                    timeShare: { work: 8, travel: 0, bank: 0, idle: 0 },
                    xpGained: { Woodcutting: 200 },
                    lastReason: 'full: inventory full',
                },
            ],
            recent: r.runs.map(x => ({
                phase: x.phase,
                runId: x.runId,
                logFile: `/logs/${x.runId}.ndjson`,
                status: 'done',
                reason: x.result.reason,
            })),
            // the 12 ticks of the phase runs are work; the settle after the last one is the plan's own idle
            timeShare: {
                work: 12,
                travel: 0,
                bank: 0,
                idle: 7,
                total: 19,
                pct: { work: 63.2, travel: 0, bank: 0, idle: 36.8 },
            },
        });
    });

    test("a declared progress is logged on each select, and a plan with none logs no 'progress'", async () => {
        const def = definePlan({
            name: 'test-plan',
            phases: [phase(train, {})],
            until: v => v.runs('train') >= 2,
            progress: v => `runs:${v.runs('train')}`,
        });
        const r = await sim(def);
        expect(r.events.filter(e => e.type === 'select').map(e => e.progress)).toEqual(['runs:0', 'runs:1']);
        const bare = await sim(plan([phase(train, {})], v => v.runs('train') >= 2));
        expect(bare.events.some(e => 'progress' in e)).toBe(false);
    });

    test('a progress that throws is logged as null with its error and does not end the plan', async () => {
        const def = definePlan({
            name: 'test-plan',
            phases: [phase(train, {})],
            until: v => v.runs('train') >= 2,
            progress: () => {
                throw new Error('boom');
            },
        });
        const r = await sim(def);
        expect(r.result.status).toBe('done');
        const selects = r.events.filter(e => e.type === 'select');
        expect(selects.map(e => e.progress)).toEqual([null, null]);
        expect(selects[0]!.progressError).toBe('boom');
    });

    test('the plan log has start, a select, phase-start and phase-end per run, and the result', async () => {
        const r = await sim(plan([phase(train, {})], v => v.runs('train') >= 2));
        expect(r.events.map(e => e.type)).toEqual([
            'start',
            'select',
            'phase-start',
            'phase-end',
            'select',
            'phase-start',
            'phase-end',
            'result',
        ]);
        expect(r.events[0]).toEqual({
            type: 'start',
            plan: 'test-plan',
            bot: 'tester',
            phases: [{ phase: 'train', task: 'train', params: {} }],
            requires: [],
            stops: [],
        });
        expect(r.events[2]).toEqual({
            type: 'phase-start',
            phase: 'train',
            index: 0,
            runId: 'phase-0-train',
            logFile: '/logs/phase-0-train.ndjson',
            // where the bot stands and the game tick, which the watchdog's detour signal measures a leg from
            tick: 0,
            pos: { x: 3222, z: 3218, level: 0 },
        });
        expect(r.events[5]).toMatchObject({ type: 'phase-start', index: 1, runId: 'phase-1-train' });
        // the plan's until read runs('train') at each choice: 0 before the first run, 1 before the second
        expect(r.events[1]).toMatchObject({ type: 'select', planReads: { "runs('train')": 0 } });
        expect(r.events[4]).toMatchObject({ type: 'select', planReads: { "runs('train')": 1 } });
        expect(r.events[3]).toEqual({
            type: 'phase-end',
            phase: 'train',
            runId: 'phase-0-train',
            status: 'done',
            reason: 'train: trained',
            durationMs: r.runs[0]!.result.durationMs,
            ticks: expect.any(Number),
            tick: expect.any(Number),
            xpGained: r.runs[0]!.result.xpGained,
        });
        expect(r.events.at(-1)).toEqual({ type: 'result', ...r.result });
    });

    test("planParams gives each phase's parsed params, raw where they don't parse, as a run's result does", async () => {
        const def = plan([phase(chop, {}), phase(train, {})]);
        expect(planParams(def)).toEqual({
            plan: 'test-plan',
            phases: [
                { phase: 'chop', task: 'chop', params: { tree: 'tree' } },
                { phase: 'train', task: 'train', params: {} },
            ],
        });
        expect((await sim(def)).result.params).toEqual(planParams(def));
        // @ts-expect-error: chop has no maple tree
        const bad = plan([phase(chop, { tree: 'maple' })]);
        expect(planParams(bad).phases[0]!.params).toEqual({ tree: 'maple' });
        expect((await sim(bad)).result.params).toEqual(planParams(bad));
    });
});

const lane = (name: string) =>
    defineTask({
        name,
        description: 'plan test lane',
        params: z.object({}),
        steps: [
            {
                name: 'go',
                when: () => true,
                *run() {
                    yield* send(act(name));
                    yield* wait('a tick', () => false, 3);
                    return { done: name };
                },
            },
        ],
    });

describe('the time share by kind', () => {
    const travel = lane('travel');
    const bank = lane('bank');

    test('a travel run is travel ticks and a bank run is bank ticks, split from work', async () => {
        const def = definePlan({
            name: 'test-plan',
            phases: [
                phase(travel, {}, { name: 'walk', when: v => v.runs('walk') === 0 }),
                phase(bank, {}, { name: 'deposit', when: v => v.runs('walk') > 0 && v.runs('deposit') === 0 }),
                phase(train, {}, { name: 'work' }),
            ],
            until: v => v.runs('work') >= 1,
        });
        const r = await sim(def);
        expect(r.result.status).toBe('done');
        const by = Object.fromEntries(r.result.phases.map(p => [p.phase, p]));
        expect(by.walk!.timeShare.travel).toBe(by.walk!.ticks);
        expect(by.deposit!.timeShare.bank).toBe(by.deposit!.ticks);
        expect(by.work!.timeShare.work).toBe(by.work!.ticks);
        const share = r.result.timeShare!;
        expect(share.travel).toBe(by.walk!.ticks);
        expect(share.bank).toBe(by.deposit!.ticks);
        expect(share.work).toBe(by.work!.ticks);
        expect(share.travel).toBeGreaterThan(0);
        expect(share.bank).toBeGreaterThan(0);
    });

    test('a kill carries the ticks of the phase run it cut in the time share', async () => {
        let killed: PlanResult | null = null;
        const r = await sim(
            chopBurn(v => v.runs('burn') >= 1),
            killable('phase-1-burn', kill => {
                killed ??= kill('killed by SIGTERM');
            }),
        );
        expect(killed).not.toBeNull();
        const k = killed!;
        const covered = k.phases.reduce((n, p) => n + p.ticks, 0);
        const cut = k.phases.find(p => p.phase === 'burn')!;
        expect(cut.ticks).toBeGreaterThan(0);
        expect(cut.timeShare.work + cut.timeShare.idle).toBe(cut.ticks);
        expect(k.timeShare!.total).toBeGreaterThanOrEqual(covered);
        // the kill's copies leave the plan's own phase totals alone: the cut run is in the copy only
        expect(r.result.phases.find(p => p.phase === 'burn')!.statuses).toEqual({ done: 1 });
    });
});

const takenTwice = () =>
    scripted('taken', [{ fail: `none${OTHERS_THERE}` }, { fail: `none${OTHERS_THERE}` }, { done: 'got it' }]);

const gotIt = (v: PlanView) => v.lastDone('taken');

describe('ran', () => {
    /** Counts itself, then waits for good. */
    const counts = defineTask({
        ...watch,
        name: 'counts',
        steps: [
            {
                name: 'count',
                when: () => true,
                run: ctx => {
                    ctx.tally('counted');
                    return { done: 'counted' };
                },
            },
        ],
    });

    test("a plan's result sums what its phase runs counted and adds its own, a predicate's once a selection", async () => {
        const r = await sim(
            plan(
                [
                    phase(
                        counts,
                        {},
                        {
                            when: v => {
                                v.tally('fallback');
                                v.tally('fallback');
                                return true;
                            },
                        },
                    ),
                ],
                v => v.runs('counts') >= 2,
            ),
        );
        expect(r.result.ran).toEqual({ counted: 2, fallback: 2 });
    });

    test('a wait for what other players had is counted by its kind', async () => {
        expect((await sim(plan([phase(takenTwice(), {})], gotIt))).result.ran).toEqual({ crowded: 2 });
        expect((await sim(plan([phase(takenTwice(), {}, { lone: true })], gotIt))).result.ran).toEqual({
            'lone-wait': 2,
        });
    });

    test('a kill reports what the phase run in progress had counted', async () => {
        const killed: PlanResult[] = [];
        let kill: ((reason: string) => PlanResult) | undefined;
        const stops = defineTask({
            ...counts,
            steps: [
                {
                    name: 'count',
                    when: () => true,
                    run: ctx => {
                        ctx.tally('counted');
                        killed.push(kill!('killed by SIGINT'));
                        return { done: 'counted' };
                    },
                },
            ],
        });
        await sim(
            plan([phase(stops, {})], v => v.runs('counts') >= 2),
            { onKillable: k => (kill = k) },
        );
        expect(killed.map(k => k.ran)).toEqual([{ counted: 1 }, { counted: 2 }]);
    });
});
