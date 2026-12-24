// Steps that only decide, and params a task does not take.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import type { TaskGuard } from '../../lib/interrupts';
import { defineTask, type Step } from '../../lib/task';
import { timeline } from '../world';
import { runDef, runTask } from './harness';
import { idle, step } from './steps';

/** Rejects a microtask later, so an unhandled rejection would surface while the test still runs. */
async function lateReject(): Promise<never> {
    await Promise.resolve();
    throw new Error('late boom');
}

/** A task guard whose async `run` (past the types) fires from `from` on. */
const asyncGuard = (from: number): TaskGuard => ({
    name: 'async',
    policy: 'abort',
    episode: () => ({}),
    when: s => s.tick >= from,
    run: lateReject as unknown as TaskGuard['run'],
});

describe('decision-only steps', () => {
    test('a plain run that returns an outcome ends the run, counted and logged like any step', async () => {
        const r = await runTask([step('decide', () => ({ done: 'decided' }))], timeline(5));
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('decide: decided');
        expect(r.result.stepRuns).toEqual({ decide: 1 });
        expect(r.result.lastStep).toBe('decide');
        expect(r.events).toContainEqual(expect.objectContaining({ type: 'step', step: 'decide' }));
        expect(r.driver.commands).toEqual([]);
    });

    test('a plain run that returns nothing lets the loop go on to the next pass', async () => {
        let runs = 0;
        const decide = step('decide', ctx => {
            if (++runs === 3) return { fail: `third run at tick ${ctx.state().tick}` };
        });
        const r = await runTask([decide], timeline(10));
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/^decide: third run at tick \d+$/);
        expect(r.result.stepRuns).toEqual({ decide: 3 });
    });

    test('a guard still acts before it', async () => {
        const r = await runTask(
            [step('decide', () => ({ done: 'decided' }))],
            timeline(10, t => ({ dialog: t === 0 })),
        );
        expect(r.result.status).toBe('done');
        expect(r.result.stepRuns).toEqual({ 'interrupt:dialog': 1, decide: 1 });
    });

    test('a run that returns a promise (an async run, past the types) ends the run as an error', async () => {
        let settled = false;
        const asyncRun = async () => {
            await Promise.resolve();
            settled = true;
            throw new Error('late boom');
        };
        // The cast stands in for a task written in plain JS or cast past the Step type.
        const r = await runTask([step('async', asyncRun as unknown as Step['run'])], timeline(5));
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toBe('step "async" returned a promise: async steps are not supported');
        expect(r.result.stepRuns).toEqual({ async: 1 });
        await Promise.resolve();
        expect(settled).toBe(true);
    });

    test('a preflight that returns a promise ends the run as an error, not "preflight: [object Promise]"', async () => {
        const def = defineTask({
            name: 'test',
            description: 'engine test',
            params: z.object({}),
            preflight: lateReject as unknown as () => string | null,
            steps: [step('idle', idle)],
        });
        const r = await runDef(def, timeline(5));
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toBe('preflight returned a promise: async preflights are not supported');
        expect(r.sends).toEqual([]);
    });

    test('a task guard that returns a promise between steps ends the run as an error', async () => {
        const r = await runTask([step('decide', () => undefined)], timeline(5), { guards: [asyncGuard(0)] });
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toBe('guard "interrupt:async" returned a promise: async guards are not supported');
        expect(r.result.stepRuns).toEqual({ 'interrupt:async': 1 });
    });

    test('a task guard that returns a promise mid-wait ends the run as an error, after the step cleans up', async () => {
        const r = await runTask([step('idle', idle)], timeline(10), { guards: [asyncGuard(3)] });
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toBe('guard "interrupt:async" returned a promise: async guards are not supported');
        expect(r.sends).toEqual(['start', 'cleanup']);
    });
});

describe('a param the task does not take', () => {
    const order: string[] = [];
    const def = defineTask({
        name: 'keys',
        description: 'engine test',
        params: z.object({ n: z.number().default(1), area: z.object({ x: z.number() }).optional() }),
        preflight: () => {
            order.push('preflight');
            return null;
        },
        steps: [step('finish', () => ({ done: 'finished' }))],
    });

    test('ends the run failed before the preflight runs, naming the key and the keys the task takes', async () => {
        order.length = 0;
        const r = await runDef(def, timeline(5), { params: { n: 2, m: 3 } });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('preflight: unknown param "m" (keys takes: n, area)');
        expect(order).toEqual([]);
        expect(r.sends).toEqual([]);
    });

    test('names every unknown key', async () => {
        const r = await runDef(def, timeline(5), { params: { m: 3, n: 2, aera: { x: 1 } } });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('preflight: unknown params "m", "aera" (keys takes: n, area)');
    });

    test('a run with only keys the task takes, a nested object holding any it likes, is unchanged', async () => {
        order.length = 0;
        const r = await runDef(def, timeline(5), { params: { n: 2, area: { x: 1, y: 2 } } });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('finish: finished');
        expect(order).toEqual(['preflight']);
    });
});
