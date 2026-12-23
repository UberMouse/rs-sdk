// Pins one full TaskResult and one PlanResult, key order included: both are printed as JSON (RESULT lines, logs).
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { send, wait } from '../../core/op';
import { definePlan, phase } from '../../lib/plan';
import { endWorld, gainsSince, runLedger } from '../../lib/run-ledger';
import { defineTask } from '../../lib/task';
import { knownTickRate } from '../../lib/tick-rate';
import { act } from '../core/fixtures';
import { simulate, simulatePlan } from '../simulate';
import { LUMBRIDGE, world } from '../world';

const BASE = world()
    .player({ at: LUMBRIDGE, hp: 9 })
    .skill('Woodcutting', 1, 0)
    .skill('Firemaking', 1, 0)
    .inv('Bones', 3)
    .inv('Tinderbox');

/** From tick 3 on: logs held, a Woodcutting level and XP gained, the bones gone, moved a tile north. */
const timeline = BASE.series(10, (w, i) => {
    if (i === 2)
        w = w.bank([
            { name: 'Copper ore', count: 10 },
            { name: 'Tin ore', count: 4 },
        ]);
    if (i === 5)
        w = w.bank([
            { name: 'Tin ore', count: 7 },
            { name: 'Bronze bar', count: 3 },
        ]);
    return i >= 3
        ? w
              .player({ at: { x: LUMBRIDGE.x, z: LUMBRIDGE.z + 1 }, hp: 9 })
              .skill('Woodcutting', 2, 90)
              .inv('Bones', 0)
              .inv('Logs', 2)
        : w;
});

const watch = defineTask({
    name: 'watch',
    description: 'ledger test',
    params: z.object({ n: z.number().default(1) }),
    steps: [
        {
            name: 'watch',
            when: () => true,
            *run() {
                yield* send(act('watch'));
                yield* wait('tick 6', s => s.tick >= 6, 20);
                return { done: 'watched' };
            },
        },
    ],
    diagnostics: () => ({ diagnostics: { idleTicks: 2 }, warnings: ['look here'] }),
});

const TASK_RESULT = {
    task: 'watch',
    bot: 'tester',
    runId: 'run-1',
    partOf: 'plan-9',
    tickMsUnknown: true,
    status: 'done',
    reason: 'watch: watched',
    endedBy: 'watch',
    params: { n: 1 },
    durationMs: 2400,
    loops: 1,
    stepRuns: { watch: 1 },
    lastStep: 'watch',
    xpGained: { Woodcutting: 90 },
    levelsGained: { Woodcutting: { from: 1, to: 2 } },
    inventoryDelta: { Bones: -3, Logs: 2 },
    finalPos: { x: 3222, z: 3219, level: 0 },
    hp: { current: 9, max: 10 },
    inCombat: false,
    screenshots: [],
    logFile: '/logs/run-1.ndjson',
    ran: {},
    diagnostics: { idleTicks: 2 },
    warnings: ['look here'],
};

const PLAN_RESULT = {
    task: 'plan:ledger-plan',
    bot: 'tester',
    runId: 'plan-1',
    tickMs: 200,
    status: 'done',
    reason: 'plan until met',
    params: { plan: 'ledger-plan', phases: [{ phase: 'watch', task: 'watch', params: { n: 1 } }] },
    durationMs: 2800,
    loops: 1,
    stepRuns: { watch: 1 },
    lastStep: 'watch',
    xpGained: { Woodcutting: 90 },
    levelsGained: { Woodcutting: { from: 1, to: 2 } },
    inventoryDelta: { Bones: -3, Logs: 2 },
    bankDelta: { 'Copper ore': -10, 'Tin ore': 3, 'Bronze bar': 3 },
    finalPos: { x: 3222, z: 3219, level: 0 },
    hp: { current: 9, max: 10 },
    inCombat: false,
    screenshots: [],
    logFile: '/logs/plan-1.ndjson',
    ran: {},
    phases: [
        {
            phase: 'watch',
            task: 'watch',
            runs: 1,
            statuses: { done: 1 },
            durationMs: 2400,
            ticks: 6,
            timeShare: { work: 6, travel: 0, bank: 0, idle: 0 },
            xpGained: { Woodcutting: 90 },
            lastReason: 'watch: watched',
        },
    ],
    recent: [
        {
            phase: 'watch',
            runId: 'phase-0-watch',
            logFile: '/logs/phase-0-watch.ndjson',
            status: 'done',
            reason: 'watch: watched',
            warnings: ['look here'],
        },
    ],
    timeShare: { work: 6, travel: 0, bank: 0, idle: 5, total: 11, pct: { work: 54.5, travel: 0, bank: 0, idle: 45.5 } },
};

describe('run results', () => {
    test('a TaskResult, every field and in order', async () => {
        const r = await simulate(watch, {
            timeline,
            partOf: 'plan-9',
            tickRate: knownTickRate({ tickMsUnknown: true }),
        });
        expect(JSON.stringify(r.result)).toBe(JSON.stringify(TASK_RESULT));
        expect(r.result).toEqual(TASK_RESULT as never);
    });

    test('a PlanResult, every field and in order', async () => {
        const def = definePlan({
            name: 'ledger-plan',
            phases: [phase(watch, {})],
            until: v => v.runs('watch') > 0,
        });
        const r = await simulatePlan(def, { timeline, tickRate: knownTickRate(200) });
        expect(JSON.stringify(r.result)).toBe(JSON.stringify(PLAN_RESULT));
        expect(r.result).toEqual(PLAN_RESULT as never);
    });

    test('no state: gains are three empty objects, the end world all null', () => {
        const ledger = runLedger(BASE.build());
        expect(JSON.stringify(gainsSince(ledger, null))).toBe('{"xpGained":{},"levelsGained":{},"inventoryDelta":{}}');
        expect(JSON.stringify(endWorld(null))).toBe('{"finalPos":null,"hp":null,"inCombat":null}');
    });

    test('a task with no diagnostics, warnings or bank leaves those keys out', async () => {
        const quiet = defineTask({
            name: 'quiet',
            description: 'ledger test',
            params: z.object({}),
            steps: [
                {
                    name: 'quiet',
                    when: () => true,
                    *run() {
                        yield* send(act('quiet'));
                        return { done: 'quiet' };
                    },
                },
            ],
        });
        const r = await simulate(quiet, { timeline: BASE.series(3, w => w) });
        const keys = Object.keys(r.result);
        for (const absent of ['diagnostics', 'warnings', 'bankDelta', 'holdsDialog'])
            expect(keys).not.toContain(absent);
        expect(keys.join(',')).toBe(
            'task,bot,runId,status,reason,endedBy,params,durationMs,loops,stepRuns,lastStep,xpGained,levelsGained,inventoryDelta,finalPos,hp,inCombat,screenshots,logFile,ran',
        );
        expect(JSON.stringify(r.result)).not.toMatch(/diagnostics|warnings|bankDelta|holdsDialog/);
        const plan = await simulatePlan(
            definePlan({ name: 'quiet-plan', phases: [phase(quiet, {})], until: v => v.runs('quiet') > 0 }),
            { timeline: BASE.series(3, w => w), tickRate: knownTickRate(200) },
        );
        const planKeys = Object.keys(plan.result);
        for (const absent of ['diagnostics', 'warnings', 'bankDelta', 'holdsDialog'])
            expect(planKeys).not.toContain(absent);
        expect(JSON.stringify(plan.result)).not.toMatch(/diagnostics|warnings|bankDelta/);
    });
});
