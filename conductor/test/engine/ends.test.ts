// How a run ends, and what its result says.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { TimelineDriver } from '../../core/drivers/timeline';
import { TickStall } from '../../core/interpret';
import { type Op, send, ticks, wait } from '../../core/op';
import { SETTLE_TICKS } from '../../lib/engine/finish';
import { defineTask, type Outcome } from '../../lib/task';
import { TICK_MS } from '../../lib/util';
import { act } from '../core/fixtures';
import { attackedFrom, type StateSpec, timeline, world, type World } from '../world';
import { runDef, runTask } from './harness';
import { xpOf, chop, idle, step } from './steps';

/** Waits for XP, then fails. */
function* chopOnce(): Op<Outcome> {
    yield* wait('xp', s => xpOf(s) > 0, 50);
    return { fail: 'out of trees' };
}

const externalStops = (events: Record<string, unknown>[]) => events.filter(e => e.type === 'external-stop');

describe('an external stop', () => {
    test('firing mid-wait cancels the step, runs its finally, and ends the run done with its reason', async () => {
        // Moving every tick, so only the external stop can end it.
        const r = await runTask(
            [step('idle', idle)],
            timeline(30, t => ({ z: 3200 + t })),
            {
                externalStop: s => (s.tick >= 5 ? 'phase until met' : null),
            },
        );
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('phase until met');
        expect(r.sends).toEqual(['start', 'cleanup']);
        expect(r.result.durationMs).toBe(5 * TICK_MS);
        expect(externalStops(r.events)).toEqual([
            { type: 'external-stop', reason: 'phase until met', tick: 5, check: expect.any(Number) },
        ]);
    });

    test('firing between steps ends the run before the next step', async () => {
        let runs = 0;
        const decide = step('decide', () => {
            runs++;
        });
        const r = await runTask([decide], timeline(10), { externalStop: () => (runs >= 3 ? 'plan stop' : null) });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('plan stop');
        expect(r.result.stepRuns).toEqual({ decide: 3 });
        expect(externalStops(r.events)).toHaveLength(1);
    });

    test('one that throws mid-wait ends the run as an error, after the step cleans up', async () => {
        const r = await runTask(
            [step('idle', idle)],
            timeline(30, t => ({ z: 3200 + t })),
            {
                externalStop: s => {
                    if (s.tick >= 5) throw new Error('plan predicate broke');
                    return null;
                },
            },
        );
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toContain('threw: plan predicate broke');
        expect(r.sends).toEqual(['start', 'cleanup']);
    });

    test('one that throws between steps ends the run as an error before the next step', async () => {
        let runs = 0;
        const decide = step('decide', () => {
            runs++;
        });
        const r = await runTask([decide], timeline(10), {
            externalStop: () => {
                if (runs >= 2) throw new Error('plan predicate broke');
                return null;
            },
        });
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toContain('threw: plan predicate broke');
        expect(r.result.stepRuns).toEqual({ decide: 2 });
    });

    test('one that already holds at the start ends the run done after preflight, with no step run', async () => {
        const order: string[] = [];
        const def = defineTask({
            name: 'test',
            description: 'engine test',
            params: z.object({}),
            preflight: () => {
                order.push('preflight');
                return null;
            },
            steps: [step('idle', idle)],
        });
        const r = await runDef(def, timeline(5), {
            externalStop: () => {
                order.push('externalStop');
                return 'already there';
            },
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('already there');
        expect(r.result.stepRuns).toEqual({});
        expect(r.sends).toEqual([]);
        expect(order).toEqual(['preflight', 'externalStop']);
    });

    test("the task's own stops are checked first", async () => {
        const r = await runTask(
            [step('idle', idle)],
            timeline(30, t => ({ xp: t >= 5 ? 20 : 0 })),
            {
                stops: [{ kind: 'xp', skill: 'Woodcutting', amount: 10 }],
                externalStop: s => (s.tick >= 5 ? 'phase until met' : null),
            },
        );
        expect(r.result.reason).toBe('reached +10 Woodcutting xp');
        expect(externalStops(r.events)).toEqual([]);
    });
});

describe('partOf', () => {
    test("is in the result only when given: the plan's runId", async () => {
        const decide = step('decide', () => ({ done: 'decided' }));
        const phase = await runTask([decide], timeline(5), { partOf: 'plan-run-7' });
        expect(phase.result.partOf).toBe('plan-run-7');
        const alone = await runTask([decide], timeline(5));
        expect('partOf' in alone.result).toBe(false);
    });
});

describe('as the run ends', () => {
    test('below the low-HP line with food at hand, the bot eats once before the result', async () => {
        // HP drops on the tick the stop is reached, so the stop ends the run before the low-HP guard acts.
        const states = timeline(20, t => ({ hp: t >= 3 ? 4 : 10, xp: t >= 3 ? 20 : 0, food: 2 }));
        const r = await runTask([step('idle', idle)], states, {
            stops: [{ kind: 'xp', skill: 'Woodcutting', amount: 10 }],
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached +10 Woodcutting xp');
        expect(r.sends).toEqual(['start', 'cleanup', 'Eat Shrimps']);
        expect(r.result.inventoryDelta).toEqual({ Shrimps: -1 });
        expect(r.result.stepRuns).toEqual({ idle: 1 });
    });

    test('a dialog that would swallow the eat is dismissed first', async () => {
        const states = timeline(20, t => ({ hp: t >= 3 ? 4 : 10, xp: t >= 3 ? 20 : 0, food: 2, dialog: t === 3 }));
        const r = await runTask([step('idle', idle)], states, {
            stops: [{ kind: 'xp', skill: 'Woodcutting', amount: 10 }],
        });
        expect(r.sends).toEqual(['start', 'cleanup', 'continue dialog', 'Eat Shrimps']);
    });

    test('above the line, or with nothing to eat, it sends nothing', async () => {
        const stops = [{ kind: 'xp' as const, skill: 'Woodcutting', amount: 10 }];
        const healthy = await runTask(
            [step('idle', idle)],
            timeline(20, t => ({ xp: t >= 3 ? 20 : 0, food: 2 })),
            {
                stops,
            },
        );
        expect(healthy.sends).toEqual(['start', 'cleanup']);
        const noFood = await runTask(
            [step('idle', idle)],
            timeline(20, t => ({ hp: t >= 3 ? 4 : 10, xp: t >= 3 ? 20 : 0, food: 0 })),
            { stops },
        );
        expect(noFood.sends).toEqual(['start', 'cleanup']);
    });

    test('under an open bank or shop it does not try: the game would refuse the eat there', async () => {
        const stops = [{ kind: 'xp' as const, skill: 'Woodcutting', amount: 10 }];
        for (const open of [(w: World) => w.bank([]), (w: World) => w.shop([])]) {
            // The modal opens on the tick the stop is reached, with HP low and food at hand.
            const states = timeline(20, t => ({ hp: t >= 3 ? 4 : 10, xp: t >= 3 ? 20 : 0, food: 2 })).map(s =>
                s.tick >= 3 ? open(world(s)).build() : s,
            );
            const r = await runTask([step('idle', idle)], states, { stops });
            expect(r.result.status).toBe('done');
            expect(r.sends).toEqual(['start', 'cleanup']);
        }
    });

    test('a client that stops ticking does not hold up the result', async () => {
        class Stalls extends TimelineDriver {
            override nextTick() {
                return this.ticksElapsed >= 3
                    ? Promise.reject(new TickStall('client stopped publishing ticks for 30s'))
                    : super.nextTick();
            }
        }
        const states = timeline(10, t => ({ hp: t >= 3 ? 4 : 10, food: 2 }));
        const r = await runTask([step('chop', chop)], [], { driver: new Stalls(states), allow: ['low-hp'] });
        expect(r.result.status).toBe('stuck');
        expect(r.result.reason).toBe('client stopped publishing ticks for 30s');
        expect(r.sends).toEqual(['chop', 'cleanup', 'Eat Shrimps']);
        expect(r.result.hp).toEqual({ current: 4, max: 10 });
    });
});

describe('the result', () => {
    test('TaskResult fields are populated, with a screenshot on a non-done finish', async () => {
        const states = timeline(10, t => (t < 3 ? { food: 2 } : { food: 1, xp: 100, level: 2 }));
        const r = await runTask([step('chop', chopOnce)], states);
        expect(r.result).toEqual({
            task: 'test',
            bot: 'tester',
            runId: 'run-1',
            status: 'failed',
            reason: 'chop: out of trees',
            endedBy: 'chop',
            params: {},
            ran: {},
            durationMs: 3 * TICK_MS,
            loops: 1,
            stepRuns: { chop: 1 },
            lastStep: 'chop',
            xpGained: { Woodcutting: 100 },
            levelsGained: { Woodcutting: { from: 1, to: 2 } },
            inventoryDelta: { Shrimps: -1 },
            finalPos: { x: 3222, z: 3218, level: 0 },
            hp: { current: 10, max: 10 },
            inCombat: false,
            screenshots: ['/shots/test-failed.png'],
            logFile: '/logs/run-1.ndjson',
        });
        expect(r.events.map(e => e.type)).toEqual(['start', 'step', 'screenshot', 'result']);
        expect(r.events.at(-1)).toEqual({ type: 'result', ...r.result });
        expect(r.printed.at(-1)).toBe('[task:test] failed: chop: out of trees');
    });
});

/** Attacks, then waits on the fight: no finally, so every send after the stop is the engine's. */
function* attackAndWait(): Op<Outcome> {
    yield* send(act('attack'));
    yield* wait('never', () => false, 1000);
    return { done: 'unreachable' };
}

/** Attacks, then fails at tick 6. */
function* giveUp(): Op<Outcome> {
    yield* send(act('attack'));
    yield* wait('tick 6', s => s.tick >= 6, 1000);
    return { fail: 'gave up' };
}

/** Ticks 0..n-1 with `spec`, attacked (a goblin beside the bot) from tick 3 until `until`. */
const fighting = (n: number, until: number, spec: (t: number) => StateSpec = () => ({})) =>
    timeline(n, spec).map((s, i) => attackedFrom(world(s), i, until).build());

describe('a stop in a fight', () => {
    // 0.05 min = 3000 ms: past it at tick 8, mid-fight.
    const stops = [{ kind: 'minutes' as const, minutes: 0.05 }];

    test('a minutes stop while attacked ends done at the first tick not attacked, sending nothing more', async () => {
        const r = await runTask([step('fight', attackAndWait)], fighting(30, 20), { stops });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached 0.05 min; fight settled in 12 ticks');
        expect(r.result.durationMs).toBe(20 * TICK_MS);
        expect(r.result.inCombat).toBe(false);
        expect(r.sends).toEqual(['attack']);
    });

    test(`a fight longer than ${SETTLE_TICKS} ticks ends at the cap, still done`, async () => {
        const r = await runTask([step('fight', attackAndWait)], fighting(10, Infinity), { stops });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe(`reached 0.05 min; still in combat after ${SETTLE_TICKS} ticks`);
        expect(r.result.durationMs).toBe((8 + SETTLE_TICKS) * TICK_MS);
        expect(r.result.inCombat).toBe(true);
        expect(r.sends).toEqual(['attack']);
    });

    test('low HP during the settle eats, and the settle goes on', async () => {
        const states = fighting(30, 20, t => ({ hp: t === 10 || t === 11 ? 4 : 10, food: 2 }));
        const r = await runTask([step('fight', attackAndWait)], states, { stops });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached 0.05 min; fight settled in 12 ticks');
        // HP is scripted low for two ticks, so the guard eats on each.
        expect(r.sends).toEqual(['attack', 'Eat Shrimps', 'Eat Shrimps']);
    });

    test('low HP during the settle with no food under fire ends failed with the low-HP reason', async () => {
        const states = fighting(30, 20, t => ({ hp: t >= 10 ? 4 : 10 }));
        const r = await runTask([step('fight', attackAndWait)], states, { stops });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith('reached 0.05 min; interrupt:low-hp: hp 4/10 at');
        expect(r.result.reason).toEndWith('no food');
        expect(r.result.endedBy).toBe('interrupt:low-hp');
        expect(r.result.durationMs).toBe(10 * TICK_MS);
        expect(r.sends).toEqual(['attack']);
    });

    test('death during the settle ends failed with the death reason, and the dead bot does not eat', async () => {
        const states = fighting(30, 20, t => ({ hp: t >= 10 ? 0 : 10, dead: t === 10, food: 2 }));
        const r = await runTask([step('fight', attackAndWait)], states, { stops });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith('reached 0.05 min; interrupt:death: died');
        expect(r.result.endedBy).toBe('interrupt:death');
        expect(r.result.durationMs).toBe(10 * TICK_MS);
        expect(r.sends).toEqual(['attack']);
    });

    test('a done run whose task hands the fight over (`handsOver`) ends at once; one for which it does not is settled', async () => {
        const handing = defineTask({
            name: 'hand-over',
            description: 'test',
            params: z.object({ hands: z.boolean() }),
            handsOver: ctx => ctx.params.hands,
            steps: [step('fight', attackAndWait)],
        });
        const run = async (hands: boolean) => runDef(handing, fighting(30, 20), { stops, params: { hands } });
        const handed = await run(true);
        expect(handed.result.reason).toBe('reached 0.05 min');
        expect(handed.result.durationMs).toBe(8 * TICK_MS);
        expect(handed.result.inCombat).toBe(true);
        const settled = await run(false);
        expect(settled.result.reason).toBe('reached 0.05 min; fight settled in 12 ticks');
    });

    test("onEnd is told whether the plan's next phase takes the fight: not where the run ends out of one", async () => {
        const told: boolean[] = [];
        const def = defineTask({
            name: 'tells',
            description: 'test',
            params: z.object({}),
            *onEnd(_, { fightTaken }) {
                told.push(fightTaken);
                yield* ticks(0);
            },
            steps: [step('fight', attackAndWait)],
        });
        await runDef(def, fighting(30, 20), { stops, handsOver: () => true });
        await runDef(def, fighting(30, 20), { stops, handsOver: () => false });
        await runDef(def, timeline(30), { stops, handsOver: () => true });
        expect(told).toEqual([true, false, false]);
    });

    test('a stop with no attacker (stale inCombat, last hit long ago) ends on its tick', async () => {
        const stale = timeline(30, () => ({ inCombat: true, lastDamageTick: 0 })).map(s => ({
            ...s,
            tick: s.tick + 17,
        }));
        const r = await runTask([step('fight', attackAndWait)], stale, { stops });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached 0.05 min');
        expect(r.result.durationMs).toBe(8 * TICK_MS);
    });

    test('an external stop mid-fight is settled the same way, and fires once', async () => {
        const r = await runTask([step('fight', attackAndWait)], fighting(30, 20), {
            externalStop: s => (s.tick >= 6 ? 'plan stop' : null),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('plan stop; fight settled in 14 ticks');
        expect(r.sends).toEqual(['attack']);
        expect(externalStops(r.events)).toHaveLength(1);
    });

    test('a stop while the bot fights a target that does not hit back is settled until the target is gone', async () => {
        // The bot targets goblin 5 from tick 3; the goblin never faces it, and dies (leaves view) at tick 20.
        const states = timeline(30, () => ({})).map((s, i) =>
            i >= 3 && i < 20
                ? world(s)
                      .fighting(5)
                      .npcBeside('Goblin', { index: 5, options: ['Attack'] })
                      .build()
                : s,
        );
        const r = await runTask([step('fight', attackAndWait)], states, { stops });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached 0.05 min; fight settled in 12 ticks');
        expect(r.result.durationMs).toBe(20 * TICK_MS);
        expect(r.sends).toEqual(['attack']);
    });

    test('a stop while the bot faces an NPC it cannot attack (a fishing spot) ends on its tick', async () => {
        const states = timeline(30, () => ({})).map(s =>
            world(s)
                .fighting(5)
                .npcBeside('Fishing spot', { index: 5, options: ['Net', 'Bait'] })
                .build(),
        );
        const r = await runTask([step('fight', attackAndWait)], states, { stops });
        expect(r.result.reason).toBe('reached 0.05 min');
        expect(r.result.durationMs).toBe(8 * TICK_MS);
    });

    test('a client that stops ticking during the settle ends the run stuck', async () => {
        class Stalls extends TimelineDriver {
            override nextTick() {
                return this.ticksElapsed >= 12
                    ? Promise.reject(new TickStall('client stopped publishing ticks for 30s'))
                    : super.nextTick();
            }
        }
        const r = await runTask([step('fight', attackAndWait)], [], { driver: new Stalls(fighting(30, 20)), stops });
        expect(r.result.status).toBe('stuck');
        expect(r.result.reason).toBe('reached 0.05 min; client stopped publishing ticks for 30s');
    });

    test('a failed run mid-fight is not settled', async () => {
        const r = await runTask([step('fight', giveUp)], fighting(30, 20));
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('fight: gave up');
        expect(r.result.durationMs).toBe(6 * TICK_MS);
        expect(r.result.inCombat).toBe(true);
    });
});
