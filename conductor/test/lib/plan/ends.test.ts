// What ends a phase run and a plan: `until`, stops, a kill, a hand-over.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { TimelineDriver } from '../../../core/drivers/timeline';
import { ticks as passTicks } from '../../../core/op';
import { definePlan, phase, planParams, type PlanResult } from '../../../lib/plan';
import { SETTLE_TICKS } from '../../../lib/engine/finish';
import { defineTask } from '../../../lib/task';
import { simulatePlan } from '../../simulate';
import {
    BASE,
    logs,
    plant,
    chop,
    burn,
    train,
    watch,
    scripted,
    failing,
    plan,
    sim,
    selected,
    stoppedAt,
    settledAt,
    chopBurn,
    killable,
    LX,
    LZ,
} from './tasks';

describe('until', () => {
    test("a phase's until ends that phase done, and the plan goes on", async () => {
        const r = await sim(
            plan(
                [
                    phase(burn, {}, { when: v => v.inv('Logs') >= 2 }),
                    phase(chop, {}, { until: v => v.inv('Logs') >= 2 }),
                ],
                v => v.runs('burn') > 0,
            ),
        );
        expect(selected(r)).toEqual(['chop', 'burn']);
        expect(r.runs[0]!.result).toMatchObject({ status: 'done', reason: 'until met', inventoryDelta: { Logs: 2 } });
        expect(r.result.reason).toBe('plan until met');
    });

    // Copper ore arrives at tick 5, in a fight from tick 3 to tick 8: the engine settles it.
    const fight = BASE.series(20, (w, i) => {
        const fighting = i >= 3 && i < 9 ? w.player({ inCombat: true, lastDamageTick: i }) : w;
        return i >= 5 ? fighting.inv('Copper ore', 1) : fighting;
    });
    test("a phase's until that holds in a fight waits for the fight to end", async () => {
        const r = await sim(
            plan([phase(watch, {}, { until: v => v.inv('Copper ore') > 0 })], v => v.runs('watch') > 0),
            {
                timeline: fight,
            },
        );
        expect(stoppedAt(r)).toBe(5);
        expect(settledAt(r)).toBe(9);
        expect(r.runs[0]!.result.reason).toBe('until met; fight settled in 4 ticks');
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met', inCombat: false });
    });

    test("the plan's until waits out a fight too", async () => {
        const r = await sim(
            plan([phase(watch, {})], v => v.inv('Copper ore') > 0),
            { timeline: fight },
        );
        expect(settledAt(r)).toBe(9);
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met', inCombat: false });
    });

    test("the plan's stops wait out a fight", async () => {
        // 0.02 min is 1200ms: tick 3, the fight's first.
        const r = await sim(plan([phase(watch, {})]), {
            timeline: fight,
            stops: [{ kind: 'minutes', minutes: 0.02 }],
        });
        expect(stoppedAt(r)).toBe(3);
        expect(settledAt(r)).toBe(9);
        expect(r.result).toMatchObject({ status: 'done', reason: 'reached 0.02 min', inCombat: false });
    });

    // The fight above, with HP low from tick 6 and no food.
    const losing = BASE.series(20, (w, i) =>
        i >= 3 && i < 9 ? w.player({ inCombat: true, lastDamageTick: i, hp: i >= 6 ? 2 : 10 }) : w,
    );
    for (const onFail of ['fail', 'continue'] as const)
        test(`a plan stop whose settle fails on low HP ends the plan failed (onFail: ${onFail})`, async () => {
            const r = await sim(plan([phase(watch, {}, { onFail })]), {
                timeline: losing,
                stops: [{ kind: 'minutes', minutes: 0.02 }],
            });
            expect(stoppedAt(r)).toBe(3);
            expect(r.runs).toHaveLength(1);
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toStartWith('watch: reached 0.02 min; interrupt:low-hp: hp 2/10');
            expect(r.result.reason).toEndWith('no food');
        });

    test(`a fight longer than ${SETTLE_TICKS} ticks ends the plan at the cap, still in combat`, async () => {
        const endless = BASE.series(SETTLE_TICKS + 20, (w, i) =>
            i >= 3 ? w.player({ inCombat: true, lastDamageTick: i }) : w,
        );
        const r = await sim(plan([phase(watch, {})]), {
            timeline: endless,
            stops: [{ kind: 'minutes', minutes: 0.02 }],
        });
        expect(stoppedAt(r)).toBe(3);
        expect(settledAt(r)).toBe(3 + SETTLE_TICKS);
        expect(r.runs[0]!.result.reason).toBe(`reached 0.02 min; still in combat after ${SETTLE_TICKS} ticks`);
        expect(r.result).toMatchObject({ status: 'done', reason: 'reached 0.02 min', inCombat: true });
    });
});

describe("the plan's until and stops", () => {
    test("the plan's until ends the running phase and the plan done", async () => {
        const r = await sim(chopBurn(v => v.inv('Logs') >= 2));
        expect(r.runs).toHaveLength(1);
        expect(r.runs[0]!.result.reason).toBe('plan until met');
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met', inventoryDelta: { Logs: 2 } });
    });

    test('an xp stop counts from the XP the plan started with, across phases', async () => {
        const r = await sim(chopBurn(), { stops: [{ kind: 'xp', skill: 'woodcutting', amount: 150 }] });
        expect(selected(r)).toEqual(['chop', 'burn', 'chop']);
        expect(r.runs[2]!.result.xpGained).toEqual({ Woodcutting: 50 });
        expect(r.result).toMatchObject({
            status: 'done',
            reason: 'reached +150 woodcutting xp',
            xpGained: { Woodcutting: 150, Firemaking: 160 },
        });
    });

    test("a minutes stop counts from the plan's start, across phases", async () => {
        // Unsettled, so the minute runs out inside a phase run rather than in a settle between two.
        const r = await sim({ ...chopBurn(), settle: false }, { stops: [{ kind: 'minutes', minutes: 1 }] });
        expect(r.result).toMatchObject({ status: 'done', reason: 'reached 1 min', durationMs: 60_000 });
        expect(r.runs.length).toBeGreaterThan(4);
        expect(r.runs.at(-1)!.result.reason).toBe('reached 1 min');
        expect(r.runs.at(-1)!.result.durationMs).toBeLessThan(60_000);
        // Compact however many runs: one entry per phase, the last few runs.
        expect(r.result.phases).toHaveLength(2);
        expect(r.result.recent.map(x => x.runId)).toEqual(r.runs.slice(-3).map(x => x.runId));
    });

    test("an injected clock is the plan's and every phase run's", async () => {
        const driver = new TimelineDriver([BASE.build()], { react: plant });
        // 1000ms a tick where the default reads TICK_MS (400): 0.05 min is tick 3, not tick 8.
        const r = await sim(plan([phase(watch, {})]), {
            driver,
            now: () => driver.state().tick * 1000,
            stops: [{ kind: 'minutes', minutes: 0.05 }],
        });
        expect(stoppedAt(r)).toBe(3);
        expect(r.runs[0]!.result.durationMs).toBe(3000);
        expect(r.result).toMatchObject({ status: 'done', reason: 'reached 0.05 min', durationMs: 3000 });
    });

    test('an unknown skill in a stop ends the plan error before any phase runs', async () => {
        const r = await sim(chopBurn(), { stops: [{ kind: 'xp', skill: 'woodcuting', amount: 1 }] });
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toContain('unknown skill "woodcuting"');
        expect(r.runs).toEqual([]);
    });
});

describe('phase runs', () => {
    test("a phase's RESULT warnings reach the plan's recent runs", async () => {
        const warned = defineTask({
            name: 'warned',
            description: 'plan test warning',
            params: z.object({}),
            diagnostics: () => ({ warnings: ['fullPackLoot: left'] }),
            steps: train.steps,
        });
        const r = await sim(plan([phase(warned, {})], v => v.runs('warned') >= 1));
        expect(r.result.recent.map(x => x.warnings)).toEqual([['fullPackLoot: left']]);
        const plain = await sim(plan([phase(train, {})], v => v.runs('train') >= 1));
        expect(plain.result.recent[0]).not.toHaveProperty('warnings');
    });

    test('a close that throws is logged, and the run still counts', async () => {
        const closed: string[] = [];
        const r = await sim(
            plan([phase(train, {})], v => v.runs('train') >= 2),
            {
                phaseRun: run => ({
                    ...run,
                    close: () => {
                        closed.push(run.runId);
                        throw new Error('close broke');
                    },
                }),
            },
        );
        expect(closed).toEqual(['phase-0-train', 'phase-1-train']);
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met', stepRuns: { train: 2 } });
        expect(r.result.recent.map(x => x.status)).toEqual(['done', 'done']);
        expect(r.events.filter(e => e.type === 'close-error')).toEqual(
            closed.map(runId => ({ type: 'close-error', phase: 'train', runId, message: 'close broke' })),
        );
    });

    test("a phase run that throws is still closed, and the plan's reason is its error, not the close's", async () => {
        const closed: string[] = [];
        const r = await sim(plan([phase(train, {})]), {
            phaseRun: run => ({
                ...run,
                sinks: {
                    ...run.sinks,
                    event: e => {
                        if (e.type === 'start') throw new Error('log broke');
                        run.sinks.event(e);
                    },
                },
                close: () => {
                    closed.push(run.runId);
                    throw new Error('close broke');
                },
            }),
        });
        expect(closed).toEqual(['phase-0-train']);
        expect(r.result).toMatchObject({ status: 'error', reason: 'phase "train" threw: log broke' });
    });
});

/** Hands a fight on, as combat and wait do with `handOver`: done two ticks after it began. */
const handing = defineTask({
    name: 'handing',
    description: 'plan test hand over',
    params: z.object({}),
    handsOver: () => true,
    steps: [
        {
            name: 'go',
            when: () => true,
            *run() {
                yield* passTicks(2);
                return { done: 'went' };
            },
        },
    ],
});

test('a plan ending after a hand-over does nothing more in the runner: the epilogue has the fight', async () => {
    const def = definePlan({
        name: 'test-plan',
        phases: [phase(handing, {}, { name: 'go' })],
        until: v => v.runs('go') >= 1,
    });
    const attacked = BASE.series(50, (w, i) =>
        i < 1
            ? w
            : w
                  .player({ inCombat: true, lastDamageTick: i })
                  .npc('Goblin', LX + 1, LZ, { index: 3, options: ['Attack'], attacking: true }),
    );
    const r = await simulatePlan(def, { timeline: attacked });
    expect(r.runs.map(x => x.phase)).toEqual(['go']);
    expect(r.result).toMatchObject({ status: 'done', inCombat: true });
    expect(r.driver.commands.filter(c => c.type === 'send')).toEqual([]);
});

describe('a kill', () => {
    test("mid-phase adds up the plan so far, the cut phase run counted as error, and leaves the plan's own totals", async () => {
        let killed: PlanResult | null = null;
        const r = await sim(
            chopBurn(v => v.runs('burn') >= 1),
            killable('phase-1-burn', kill => {
                killed ??= kill('killed by SIGTERM');
            }),
        );
        expect(killed).toMatchObject({
            task: 'plan:test-plan',
            runId: 'plan-1',
            status: 'error',
            reason: 'killed by SIGTERM',
            params: planParams(chopBurn()),
            stepRuns: { chop: 1, burn: 1 },
            lastStep: 'burn',
            xpGained: { Woodcutting: 100 },
        });
        expect(killed!.phases).toMatchObject([
            { phase: 'burn', runs: 1, statuses: { error: 1 }, lastReason: 'killed by SIGTERM' },
            { phase: 'chop', runs: 1, statuses: { done: 1 } },
        ]);
        expect(killed!.recent.map(x => [x.runId, x.status])).toEqual([
            ['phase-0-chop', 'done'],
            ['phase-1-burn', 'error'],
        ]);
        // The kill's copies leave the plan's own summaries alone.
        expect(r.result.phases.find(p => p.phase === 'burn')!.statuses).toEqual({ done: 1 });
    });

    test('before any phase run has no phase totals', async () => {
        let killed: PlanResult | null = null;
        await sim(
            plan([phase(train, {})], v => v.runs('train') >= 1),
            {
                onKillable: kill => {
                    killed = kill('killed by SIGINT');
                },
            },
        );
        expect(killed).toMatchObject({ status: 'error', reason: 'killed by SIGINT', stepRuns: {}, recent: [] });
        expect(killed!.phases.map(p => p.runs)).toEqual([0]);
    });

    test('while a phase run closes counts that run with its own result', async () => {
        let killed: PlanResult | null = null;
        let kill: ((reason: string) => PlanResult) | null = null;
        await sim(
            chopBurn(v => v.runs('burn') >= 1),
            {
                onKillable: k => {
                    kill = k;
                },
                phaseRun: run => ({
                    ...run,
                    close: () => {
                        killed ??= kill!('killed by SIGHUP');
                    },
                }),
            },
        );
        expect(killed!.recent).toMatchObject([{ phase: 'chop', status: 'done' }]);
        expect(killed!.phases.find(p => p.phase === 'chop')!.statuses).toEqual({ done: 1 });
    });
});

describe('runPlan: a phase run that holds its dialog', () => {
    /** Ends done at once, holding the open dialog for the next phase (as combat's stopOnDialog does). */
    const holder = defineTask({
        name: 'holder',
        description: 'plan test: ends holding its dialog',
        params: z.object({}),
        // The dialog is open from the first state: the dialog guard would answer it before the step.
        allow: ['dialog'],
        holdsDialog: (_p, s) => s.dialog.isOpen,
        steps: [{ name: 'stop', when: () => true, run: () => ({ done: 'dialog opened' }) }],
    });
    /** Answers a dialog: it allows the dialog guard, so its start leaves the dialog open. */
    const answer = { ...scripted('answer', [{ done: 'answered' }]), allow: ['dialog'] as const };
    const choiceOpen = [BASE.dialog({ options: ['Yes', 'No'] }).build()];

    test('a plan ending on it says so, and nothing between the run and the end acts on the bot', async () => {
        const r = await sim(
            plan([phase(holder, {})], v => v.last?.phase === 'holder'),
            { timeline: choiceOpen },
        );
        expect(r.result.status).toBe('done');
        expect(r.result.holdsDialog).toBe(true);
        expect(r.driver.commands.filter(c => c.type === 'send')).toEqual([]);
        expect(r.driver.state().dialog.isOpen).toBe(true);
    });

    test('the next phase starts with the dialog still open, and a plan ending after it holds nothing', async () => {
        const r = await sim(
            plan(
                [phase(holder, {}, { when: v => v.last === null }), phase(answer, {})],
                v => v.last?.phase === 'answer',
            ),
            { timeline: choiceOpen },
        );
        expect(r.runs.map(x => x.phase)).toEqual(['holder', 'answer']);
        expect(r.runs[0]!.result.holdsDialog).toBe(true);
        expect(r.runs[1]!.events.find(e => e.type === 'step')?.step).toBe('try');
        expect(r.driver.commands.filter(c => c.type === 'send')).toEqual([]);
        expect('holdsDialog' in r.result).toBe(false);
    });

    test('a plan ending non-done after a holding run has no holdsDialog key, so the epilogue runs', async () => {
        const r = await sim(plan([phase(holder, {}, { when: v => v.last === null }), phase(failing('bad'), {})]), {
            timeline: choiceOpen,
        });
        expect(r.runs[0]!.result.holdsDialog).toBe(true);
        expect(r.result.status).not.toBe('done');
        expect('holdsDialog' in r.result).toBe(false);
    });

    test('a kill after a holding run has no holdsDialog key', async () => {
        let killed: PlanResult | null = null;
        await sim(
            plan([phase(holder, {})], v => v.last?.phase === 'holder'),
            {
                timeline: choiceOpen,
                onKillable: kill => {
                    killed = kill('killed by SIGINT');
                },
            },
        );
        expect(killed).not.toBeNull();
        expect('holdsDialog' in killed!).toBe(false);
    });
});

test('`counts` is given the view the phase was chosen on and the one its run ended in', async () => {
    const seen: (number | undefined)[][] = [];
    const def = definePlan({
        name: 'counting',
        description: 'counts by what a run ended in',
        phases: [
            phase(
                chop,
                {},
                { name: 'chop', counts: (_, v, now) => (seen.push([v, now].map(x => x && logs(x.state))), []) },
            ),
        ],
        until: v => v.last !== null,
    });
    await simulatePlan(def, { timeline: [BASE.build()], react: plant });
    expect(seen).toContainEqual([0, 4]);
});
