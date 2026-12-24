// What the engine looks at on every tick of a wait: the stops, the watchdog, the budgets.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { beat } from '../../actions/tick3';
import { TimelineDriver } from '../../core/drivers/timeline';
import { TickStall } from '../../core/interpret';
import { type Op, send, ticks, wait } from '../../core/op';
import { MAX_NO_EFFECT_STEPS, MAX_STEP_COMMANDS } from '../../lib/engine';
import type { TaskGuard } from '../../lib/interrupts';
import type { Outcome, Step, TaskContext } from '../../lib/task';
import { TICK_MS } from '../../lib/util';
import { act } from '../core/fixtures';
import { timeline } from '../world';
import { runTask } from './harness';
import { chop, idle, step } from './steps';

/** Sends forever without waiting; its finally sends `cleanup`. */
function* spam(): Op<Outcome> {
    try {
        for (;;) yield* send(act('spam'));
    } finally {
        yield* send(act('cleanup'));
    }
}

/** An item in the pack. */
const slot = (n: number, name: string) => ({ slot: n, id: n, name, count: 1, optionsWithIndex: [] });

function* asks(ctx: TaskContext): Op<Outcome> {
    ctx.robbed('Baker');
    ctx.robbed('Silk merchant');
    ctx.tally('own fallback');
    yield* send(act('ping'));
    return { done: 'asked' };
}

/** One 3-tick beat: the knife on the log, its menu, and the click. */
function* oneBeat(): Op<Outcome> {
    yield* beat({ knife: slot(0, 'Knife'), log: slot(1, 'Logs') }, () => act('fish'));
    return { done: 'beaten' };
}

/** Waits a tick, then throws. */
function* boom(): Op<Outcome> {
    yield* wait('a tick', () => false, 1);
    throw new Error('boom');
}

/** A step that waits what ctx.stepTicksLeft() says is left, plus `extra`, recording what it read. */
const spendLeft = (extra: number, seen: (number | undefined)[]): Step => ({
    name: 'spend',
    when: () => true,
    *run(ctx) {
        const left = ctx.stepTicksLeft();
        seen.push(left);
        yield* ticks(3);
        seen.push(ctx.stepTicksLeft());
        yield* ticks((left ?? 0) - 3 + extra);
        return { done: `waited at tick ${ctx.state().tick}` };
    },
});

describe('onTick during a generator step', () => {
    test('an xp stop ends the run mid-wait as done', async () => {
        const r = await runTask(
            [step('idle', idle)],
            timeline(30, t => ({ xp: t >= 5 ? 20 : 0 })),
            {
                stops: [{ kind: 'xp', skill: 'Woodcutting', amount: 10 }],
            },
        );
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached +10 Woodcutting xp');
        expect(r.sends).toEqual(['start', 'cleanup']);
        expect(r.result.durationMs).toBe(5 * TICK_MS);
    });

    test('a minutes stop ends the run mid-wait as done', async () => {
        // 0.01 min = 600 ms: past it on the second tick.
        const r = await runTask(
            [step('idle', idle)],
            timeline(30, t => ({ z: 3200 + t })),
            {
                stops: [{ kind: 'minutes', minutes: 0.01 }],
            },
        );
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached 0.01 min');
        expect(r.result.durationMs).toBe(2 * TICK_MS);
        expect(r.sends).toEqual(['start', 'cleanup']);
    });

    test('the watchdog ends a run that changes nothing as stuck', async () => {
        const r = await runTask([step('idle', idle)], timeline(3), { stuckAfterMs: 5 * TICK_MS });
        expect(r.result.status).toBe('stuck');
        expect(r.result.reason).toBe('no XP, position, HP or inventory change for 2s (last step: idle)');
        expect(r.result.durationMs).toBe(6 * TICK_MS);
        expect(r.sends).toEqual(['start', 'cleanup']);
    });

    test('a step that returns at once forever ends stuck after MAX_NO_EFFECT_STEPS runs', async () => {
        let runs = 0;
        const r = await runTask(
            [
                step('instant', () => {
                    runs++;
                }),
            ],
            timeline(3),
        );
        expect(r.result.status).toBe('stuck');
        expect(r.result.reason).toBe(
            `step instant completed ${MAX_NO_EFFECT_STEPS + 1} times with no tick or state change`,
        );
        expect(runs).toBe(MAX_NO_EFFECT_STEPS + 1);
    });

    test('cheap steps resolving within a tick do not trip it: a new tick resets the count', async () => {
        let runs = 0;
        const r = await runTask(
            [
                step('burst', function* () {
                    // Many instant runs per tick, then a wait: the tick advancing resets the count.
                    if (++runs % MAX_NO_EFFECT_STEPS !== 0) return;
                    yield* ticks(1);
                    if (runs >= MAX_NO_EFFECT_STEPS * 4) return { done: 'enough' };
                }),
            ],
            timeline(10),
        );
        expect(r.result.status).toBe('done');
        expect(runs).toBe(MAX_NO_EFFECT_STEPS * 4);
    });

    test('a state change on the same tick resets the count', async () => {
        // The bot's xp grows every time the state is read, with the tick standing still.
        class Moving extends TimelineDriver {
            private reads = 0;
            override state(): BotWorldState {
                const s = super.state();
                return { ...s, skills: [{ ...s.skills[0]!, experience: ++this.reads }] };
            }
        }
        let runs = 0;
        const r = await runTask(
            [
                step('moving', () => {
                    if (++runs > MAX_NO_EFFECT_STEPS * 3) return { done: 'enough' };
                }),
            ],
            [],
            { driver: new Moving(timeline(3)) },
        );
        expect(r.result.status).toBe('done');
        expect(runs).toBe(MAX_NO_EFFECT_STEPS * 3 + 1);
    });

    test('a guard run between instant steps resets the count', async () => {
        let runs = 0;
        const fired = new Set<number>();
        const every40: TaskGuard = {
            name: 'every40',
            policy: 'abort',
            episode: () => ({}),
            when: () => runs > 0 && runs % 40 === 0 && !fired.has(runs),
            run: () => {
                fired.add(runs);
                return undefined;
            },
        };
        const r = await runTask(
            [
                step('instant', () => {
                    if (++runs >= MAX_NO_EFFECT_STEPS * 4) return { done: 'enough' };
                }),
            ],
            timeline(3),
            { guards: [every40] },
        );
        expect(r.result.status).toBe('done');
        expect(runs).toBe(MAX_NO_EFFECT_STEPS * 4);
    });

    test('the step timeout cancels the step as a tick budget and runs its finally', async () => {
        // Moving every tick, so only the step budget can end it.
        const r = await runTask(
            [step('idle', idle)],
            timeline(30, t => ({ z: 3200 + t })),
            {
                stepTimeoutMs: 5 * TICK_MS,
            },
        );
        expect(r.result.status).toBe('stuck');
        expect(r.result.reason).toBe('step "idle" ran over 5 ticks (2s)');
        expect(r.sends).toEqual(['start', 'cleanup']);
    });

    test('ctx.stepTicksLeft is the step budget less the ticks spent, and waiting all of it is within budget', async () => {
        const seen: (number | undefined)[] = [];
        // Moving every tick, so only the step budget can end it.
        const r = await runTask(
            [spendLeft(0, seen)],
            timeline(30, t => ({ z: 3200 + t })),
            {
                stepTimeoutMs: 10 * TICK_MS,
            },
        );
        expect(seen).toEqual([10, 7]);
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('spend: waited at tick 10');
    });

    test('one tick past ctx.stepTicksLeft is where the engine ends the step', async () => {
        const seen: (number | undefined)[] = [];
        const r = await runTask(
            [spendLeft(1, seen)],
            timeline(30, t => ({ z: 3200 + t })),
            {
                stepTimeoutMs: 10 * TICK_MS,
            },
        );
        expect(r.result.status).toBe('stuck');
        expect(r.result.reason).toBe('step "spend" ran over 10 ticks (4s)');
        expect(r.result.durationMs).toBe(11 * TICK_MS);
    });

    test('ctx.stepTicksLeft is undefined outside a generator step, and each step run starts a full budget', async () => {
        const seen: (number | undefined)[] = [];
        let runs = 0;
        const decide: Step = {
            name: 'decide',
            when: () => runs === 1,
            run: ctx => {
                seen.push(ctx.stepTicksLeft());
                runs++;
            },
        };
        const again: Step = {
            name: 'again',
            when: () => runs !== 1,
            *run(ctx) {
                seen.push(ctx.stepTicksLeft());
                yield* ticks(4);
                if (++runs === 3) return { done: 'twice' };
            },
        };
        const r = await runTask(
            [decide, again],
            timeline(30, t => ({ z: 3200 + t })),
            {
                stepTimeoutMs: 10 * TICK_MS,
            },
        );
        expect(r.result.reason).toBe('again: twice');
        expect(seen).toEqual([10, undefined, 10]);
    });

    test('a step that sends forever without waiting fails at the command cap, running its finally', async () => {
        const r = await runTask([step('spam', spam)], timeline(3));
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain(`yielded over ${MAX_STEP_COMMANDS} commands`);
        expect(r.sends.length).toBe(MAX_STEP_COMMANDS + 1);
        expect(r.sends.at(-1)).toBe('cleanup');
    });

    test('the command cap counts per tick, so a step that waits may send more in total', async () => {
        const rounds = MAX_STEP_COMMANDS / 10 + 20;
        function* chatty(): Op<Outcome> {
            for (let round = 0; round < rounds; round++) {
                for (let i = 0; i < 10; i++) yield* send(act('ping'));
                yield* wait('a tick', () => false, 1);
            }
            return { done: 'all sent' };
        }
        const r = await runTask(
            [step('chatty', chatty)],
            timeline(rounds + 1, t => ({ z: 3200 + t })),
        );
        expect(r.result.status).toBe('done');
        expect(r.sends.length).toBe(rounds * 10);
        expect(r.sends.length).toBeGreaterThan(MAX_STEP_COMMANDS);
    });

    test('a step that throws ends the run as an error with an exception event', async () => {
        const r = await runTask([step('boom', boom)], timeline(5));
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toBe('boom threw: boom');
        expect(r.events).toContainEqual(expect.objectContaining({ type: 'exception', message: 'boom' }));
    });

    // 2026-12-23: the engine's own view of the driver left midTick out, and every beat went out on arrival of its state
    test("a beat waits for the middle of the tick on the run's driver", async () => {
        const sentAtHold: number[] = [];
        class Holds extends TimelineDriver {
            override async midTick() {
                sentAtHold.push(this.commands.length);
                return true;
            }
        }
        const r = await runTask([step('beat', oneBeat)], [], { driver: new Holds(timeline(5)) });
        expect(r.result.reason).toBe('beat: beaten');
        expect(sentAtHold).toEqual([0]);
        expect(r.sends).toHaveLength(4);
        expect(r.result.ran).toEqual({ held: 1 });
    });

    test('the result counts by name what acted, and what could not', async () => {
        const refuses = new TimelineDriver(timeline(5), {
            robbed: o => (o === 'Baker' ? true : null),
            respond: () => ({ success: false, message: 'no', reason: 'not-ours' }),
        });
        const r = await runTask([step('beat', oneBeat)], timeline(5));
        expect(r.result.ran).toEqual({ 'not held': 1 });
        const told = await runTask([step('asks', asks)], [], { driver: refuses });
        expect(told.result.ran).toEqual({ 'own fallback': 1, 'refused:not-ours': 1, robbed: 1, 'robbed not known': 1 });
        expect((await runTask([step('nothing', () => ({ done: 'idle' }))], timeline(5))).result.ran).toEqual({});
    });

    test('a client that stops publishing ticks ends the run stuck', async () => {
        class Stalls extends TimelineDriver {
            override nextTick() {
                return this.ticksElapsed >= 3
                    ? Promise.reject(new TickStall('client stopped publishing ticks for 30s'))
                    : super.nextTick();
            }
        }
        const r = await runTask([step('chop', chop)], [], { driver: new Stalls(timeline(10)) });
        expect(r.result.status).toBe('stuck');
        expect(r.result.reason).toBe('client stopped publishing ticks for 30s');
        expect(r.sends).toEqual(['chop', 'cleanup']);
    });
});
