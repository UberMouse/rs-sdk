// A plan that would end `done` with the bot in a fight runs its way out first (lib/plan/runner.ts `endPlan`).
import { describe, expect, test } from 'bun:test';
import { definePlan, phase, type PlanDef } from '../../lib/plan';
import { WAY_OUT_TICKS } from '../../lib/plan/runner';
import travelTask from '../../tasks/travel';
import waitTask from '../../tasks/wait';
import { TICK_MS } from '../../lib/util';
import { walking } from '../react';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const AT = { x: 3222, z: 3218 };
const calm = world().player({ hp: 30, maxHp: 40, inCombat: false, at: AT });
const attacked = world().player({ hp: 30, maxHp: 40, inCombat: true, at: AT }).npcBeside('Goblin', { attacking: true });

const plan = (atStop: boolean): PlanDef =>
    definePlan({
        name: 'test-way-out',
        phases: [
            phase(waitTask, { ticks: 500 }, { name: 'work' }),
            phase(
                travelTask,
                { to: { x: 3200, z: 3218 }, flee: true },
                { name: 'out', when: () => false, ...(atStop && { atStop: () => true }) },
            ),
        ],
    });
/** Attacked from tick 3, as long as the bot is near where it was. */
const fight = calm.series(400, (w, i) =>
    i < 3 ? w : attacked.player({ lastDamageTick: i, at: { x: AT.x, z: AT.z } }),
);
const run = (def: PlanDef, stops = [{ kind: 'ticks' as const, ticks: 10 }]) =>
    simulatePlan(def, { timeline: fight, react: walking(), stops });

describe('a plan stop met in a fight', () => {
    test('runs the way-out phase before the plan ends, without waiting the fight out first', async () => {
        const r = await run(plan(true));
        expect(r.runs.map(x => x.phase)).toEqual(['work', 'out']);
        expect(r.result.status).toBe('done');
        // Still hit at the end of it: the reason says the way out did not get there.
        expect(r.result.reason).toStartWith('reached 10 ticks; way out out: ');
        // No 100-tick settle: the way out starts at once.
        expect(r.runs[0]!.result.reason).not.toContain('in combat after');
    });

    test('with no way-out phase the plan ends as before', async () => {
        const r = await run(plan(false));
        expect(r.runs.map(x => x.phase)).toEqual(['work']);
    });

    test('a way out that gets clear leaves the reason as the stop', async () => {
        const over = calm.series(400, (w, i) =>
            i < 3 || i > 16
                ? w
                : w.player({ inCombat: true, lastDamageTick: i }).npcBeside('Goblin', { attacking: true }),
        );
        const r = await simulatePlan(plan(true), {
            timeline: over,
            react: walking(),
            stops: [{ kind: 'ticks', ticks: 10 }],
        });
        expect(r.runs.map(x => x.phase)).toEqual(['work', 'out']);
        expect(r.result).toMatchObject({ status: 'done', reason: 'reached 10 ticks' });
    });

    test('bounded: a way out that never gets there is ended, and named', async () => {
        const r = await simulatePlan(plan(true), {
            timeline: fight,
            react: walking(undefined, () => true),
            stops: [{ kind: 'ticks', ticks: 10 }],
        });
        expect(r.runs[1]!.result.durationMs).toBeLessThanOrEqual((WAY_OUT_TICKS + 1) * TICK_MS);
        expect(r.result.reason).toContain('way out out: ');
    });

    test('low on HP with no food: no way out, the epilogue acts at once', async () => {
        const low = attacked.player({ hp: 5 }).series(100, (w, i) => w.player({ lastDamageTick: i }));
        const r = await simulatePlan(plan(true), { timeline: low, stops: [{ kind: 'ticks', ticks: 0 }] });
        expect(r.runs.map(x => x.phase)).toEqual([]);
    });
});
