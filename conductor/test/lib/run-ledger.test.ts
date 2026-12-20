// Pins one full TaskResult and one PlanResult, key order included: both are printed as JSON (RESULT lines, logs).
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { send, wait } from '../../core/op';
import { definePlan, phase } from '../../lib/plan';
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
    tickMs: 200,
    tickMsAssumed: true,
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
    phases: [
        {
            phase: 'watch',
            task: 'watch',
            runs: 1,
            statuses: { done: 1 },
            durationMs: 2400,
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
};

describe('run results', () => {
    test('a TaskResult, every field and in order', async () => {
        const r = await simulate(watch, {
            timeline,
            partOf: 'plan-9',
            tickRate: knownTickRate({ tickMs: 200, tickMsAssumed: true }),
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
});
