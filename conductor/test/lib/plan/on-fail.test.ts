// What a failed phase run does to its plan.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { ticks as passTicks } from '../../../core/op';
import { definePlan, type Phase, phase, type PlanDef } from '../../../lib/plan';
import { LOST_GIVE_UP_TICKS, OTHERS_THERE } from '../../../lib/lost';
import {
    CROWDED_RETRIES,
    CROWDED_TICKS,
    LONE_RESPAWN_TICKS,
    LONE_TOTAL_TICKS,
    LONE_WAIT_TICKS,
    Rails,
    REAL_GAIN_XP_PER_LEVEL,
} from '../../../lib/plan/rails';
import { defineTask, type Outcome, type TaskResult } from '../../../lib/task';
import combat from '../../../tasks/combat';
import waitTask from '../../../tasks/wait';
import type { PlanSimulation } from '../../simulate';
import { world } from '../../world';
import { BASE, train, watch, scripted, plan, sim, selected, busy } from './tasks';

/** A phase that always fails, under 'continue', above one that always trains. */
const failsUntil = (maxFails?: number) =>
    sim(plan([phase(scripted('primary', [{ fail: 'busy' }]), {}, { onFail: 'continue', maxFails }), phase(train, {})]));

/** A plan of `phases` whose defaults retry, at most 2 failures in a row. */
const withDefaults = (phases: Phase[]) =>
    definePlan({ name: 'test-plan', phases, defaults: { onFail: 'retry', maxFails: 2 } });

/** A task whose preflight refuses with `reasons` in turn (the last repeating), then never runs. */
const refusing = (name: string, reasons: (string | null)[]) => {
    let n = 0;
    return defineTask({
        name,
        description: 'plan test preflight refusal',
        params: z.object({}),
        preflight: () => reasons[Math.min(n++, reasons.length - 1)] ?? null,
        steps: [{ name: 'try', when: () => true, run: () => ({ done: 'ran' }) }],
    });
};

/** Each phase run's status and the onFail decision its phase-end logged ('-' for none). */
const decisions = (r: PlanSimulation) =>
    r.events.filter(e => e.type === 'phase-end').map(e => `${e.status} ${e.onFail ?? '-'}`);

/** A task that looks for something for 60 ticks, then fails `why`. */
const waiting = (why: string) =>
    defineTask({
        name: 'primary',
        description: 'plan test wait',
        params: z.object({}),
        steps: [
            {
                name: 'try',
                when: () => true,
                *run() {
                    yield* passTicks(60);
                    return { fail: why };
                },
            },
        ],
    });

/** A failure for want of what other players had, after `xpGained`. */
const crowded = (xpGained: Record<string, number> = {}) =>
    ({ status: 'failed', reason: `none${OTHERS_THERE}`, xpGained }) as TaskResult;

const lone = (outcome: string, opts = {}) => plan([phase(waiting(outcome), {}, { lone: true, ...opts })]);

const turn = (name: string, other: string) =>
    phase(
        waiting('never'),
        {},
        { name, lone: true, when: v => v.runs(name) <= v.runs(other), until: v => v.state.tick % 8 === 7 },
    );

/** BASE on that tick. */
const onTick = (tick: number) => BASE.tick(tick).build();

/** `def` played from `w`, and for how many ticks its end says it waited for others. */
const waited = async (def: PlanDef, w: typeof BASE) => {
    const r = await sim(def, { timeline: [w.build()] });
    const ticks = Number(/for (\d+) ticks/.exec(r.result.reason)?.[1]);
    return { ...r, ticks };
};

describe('onFail', () => {
    test("'fail' (the default) ends the plan with the phase's status and reason", async () => {
        const r = await sim(plan([phase(scripted('broken', [{ fail: 'broke' }]), {})]));
        expect(r.result).toMatchObject({ status: 'failed', reason: 'broken: try: broke' });
        expect(r.result.screenshots).toEqual(['/shots/broken-failed.png']);
    });

    test('a stuck phase ends the plan stuck', async () => {
        const stall = defineTask({ ...watch, name: 'stall', stuckAfterMs: 2000 });
        const r = await sim(plan([phase(stall, {})]));
        expect(r.result.status).toBe('stuck');
        expect(r.result.reason).toStartWith('stall: no XP, position, HP or inventory change');
    });

    test("'continue' skips the failed phase once, so the phase below gets the turn", async () => {
        const r = await sim(
            plan(
                [phase(scripted('primary', [{ fail: 'busy' }]), {}, { onFail: 'continue' }), phase(train, {})],
                v => v.runs('train') >= 2,
            ),
        );
        expect(selected(r)).toEqual(['primary', 'train', 'primary', 'train']);
        expect(r.result.status).toBe('done');
    });

    test('the function form decides from the result', async () => {
        const seen: string[] = [];
        const r = await sim(
            plan([
                phase(
                    scripted('primary', [{ fail: 'retry later' }, { fail: 'fatal' }]),
                    {},
                    {
                        onFail: res => {
                            seen.push(`${res.status} ${res.reason}`);
                            return res.reason.includes('retry') ? 'continue' : 'fail';
                        },
                    },
                ),
                phase(train, {}),
            ]),
        );
        expect(seen).toEqual(['failed try: retry later', 'failed try: fatal']);
        expect(selected(r)).toEqual(['primary', 'train', 'primary']);
        expect(r.result).toMatchObject({ status: 'failed', reason: 'primary: try: fatal' });
    });

    test('maxFails failures in a row (default 3) fail the plan', async () => {
        const byDefault = await failsUntil();
        expect(selected(byDefault)).toEqual(['primary', 'train', 'primary', 'train', 'primary']);
        expect(byDefault.result).toMatchObject({
            status: 'failed',
            reason: 'primary failed 3 times in a row: try: busy',
        });
        const two = await failsUntil(2);
        expect(selected(two)).toEqual(['primary', 'train', 'primary']);
        expect(two.result.reason).toBe('primary failed 2 times in a row: try: busy');
    });

    test("one whose target other players had is tried again until the lost rule's ticks are up, where the plan would end", async () => {
        for (const onFail of [undefined, 'retry'] as const) {
            const r = await sim(plan([phase(waiting(`none left${OTHERS_THERE}`), {}, { onFail, maxFails: 1 })]));
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toEndWith(OTHERS_THERE);
            // the first failure, then as many 60-tick runs as reach LOST_GIVE_UP_TICKS
            expect(selected(r)).toHaveLength(1 + Math.ceil(LOST_GIVE_UP_TICKS / 60));
        }
        const alone = await sim(plan([phase(waiting('none left'), {})]));
        expect(selected(alone)).toEqual(['primary']);
    });

    test('the wait for others starts again after XP or any other end', () => {
        const p = phase(train, {});
        const other = { status: 'failed', reason: 'broke', xpGained: {} } as TaskResult;
        for (const [between, waits] of [
            [crowded(), false],
            [crowded({ Attack: 40 }), true],
            [other, true],
        ] as const) {
            const rails = new Rails(plan([p]), {}, BASE.build());
            expect(rails.waitsForOthers(p, crowded(), 'fail', onTick(100))).toBe(true);
            rails.waitsForOthers(p, between, 'fail', onTick(500));
            expect(rails.waitsForOthers(p, crowded(), 'fail', onTick(100 + LOST_GIVE_UP_TICKS))).toBe(waits);
        }
    });

    test('a wait for others with a little XP each time counts after its retries and its ticks, until a real gain', () => {
        const p = phase(train, {});
        const LEVEL = 20;
        const real = REAL_GAIN_XP_PER_LEVEL * LEVEL;
        const tries = (every: number, xp: number) => {
            const rails = new Rails(plan([p]), {}, BASE.build());
            const w = BASE.skill('Attack', LEVEL, 0);
            return Array.from({ length: 40 }, (_, i) =>
                rails.waitsForOthers(p, crowded({ Attack: xp }), 'retry', w.tick(i * every).build()),
            );
        };
        // Whichever is later: the ticks for short runs, the retries for long ones; and it stays counted.
        expect(tries(100, 1).indexOf(false)).toBe(CROWDED_TICKS / 100);
        expect(tries(400, 1).indexOf(false)).toBe(CROWDED_RETRIES);
        expect(tries(400, 1).slice(CROWDED_RETRIES)).not.toContain(true);
        // A real gain in one run, or over several within the wait, starts it again.
        expect(tries(400, real)).not.toContain(false);
        expect(tries(400, real / 5)).not.toContain(false);
        expect(tries(400, real / 20).indexOf(false)).toBe(CROWDED_RETRIES);
    });

    describe('lone: the server has one of what the phase works on', () => {
        const RIVAL = BASE.otherPlayer('Rival', 7);

        test('a failure is no strike: it is tried again for as long as others may have it, and the end says so', async () => {
            const crowd = await waited(lone('no option', { maxFails: 1 }), RIVAL);
            expect(crowd.result).toMatchObject({ status: 'failed', code: 'repeat-fail' });
            expect(crowd.result.reason).toMatch(/^primary: other players had it for \d+ ticks \(last: .*no option\)$/);
            expect(crowd.ticks).toBeGreaterThanOrEqual(LONE_WAIT_TICKS);
            expect(crowd.ticks).toBeLessThan(LONE_WAIT_TICKS + 100);

            const alone = await waited(lone('no option', { maxFails: 1 }), BASE);
            expect(alone.result.reason).toMatch(/^primary: it was gone for \d+ ticks/);
            expect(alone.ticks).toBeGreaterThanOrEqual(LONE_RESPAWN_TICKS);
            expect(alone.ticks).toBeLessThan(LONE_RESPAWN_TICKS + 100);
        });

        test('one that fails at once does not spin: ticks pass between two tries', async () => {
            const instant = scripted(
                'primary',
                Array.from({ length: 500 }, () => ({ fail: 'no option' })),
            );
            const r = await waited(plan([phase(instant, {}, { lone: true })]), BASE);
            expect(r.result.reason).toStartWith('primary: it was gone for');
            expect(selected(r).length).toBeLessThanOrEqual(LONE_RESPAWN_TICKS);
        });

        test('a target that comes free goes on, with no failure left behind', async () => {
            const outcomes: Outcome[] = [
                ...Array.from({ length: 9 }, () => ({ fail: 'no option' })),
                { done: 'did it' },
            ];
            const r = await sim(
                plan([phase(scripted('primary', outcomes), {}, { lone: true })], v => v.last?.status === 'done'),
            );
            expect(r.result.status).toBe('done');
            expect(selected(r)).toHaveLength(10);
        });

        test('XP, progress or another end starts the wait again; a failure of its own counts as ever', () => {
            const p = phase(train, {}, { lone: true });
            const failed = { status: 'failed', reason: 'gone', xpGained: {} } as TaskResult;
            const run = (from: number, to: number, o: { result?: TaskResult; xp?: number; after?: string } = {}) => ({
                phase: p,
                result: o.result ?? failed,
                decision: undefined,
                phaseUntil: false,
                before: BASE.tick(from).build(),
                now: RIVAL.skill('Woodcutting', 1, o.xp ?? 0)
                    .tick(to)
                    .build(),
                progress: { before: 'a', after: o.after ?? 'a' },
            });
            const rails = () => new Rails(plan([p]), {}, BASE.build());
            const long = LONE_WAIT_TICKS - 10;
            const straight = rails();
            expect(straight.waitsForLone(run(0, 60))).toBe(true);
            expect(straight.waitsForLone(run(60, long))).toBe(true);
            expect(straight.waitsForLone(run(long, long + 20))).toMatchObject({ status: 'failed' });

            // hits on a boss, then it was somebody else's
            const lost = { ...failed, reason: `gone${OTHERS_THERE}` };
            const hit = rails();
            expect(hit.waitsForLone(run(0, long))).toBe(true);
            expect(hit.waitsForLone(run(long, long + 5, { result: lost, xp: 40 }))).toBe(true);
            expect(hit.waitsForLone(run(long + 5, long + 60))).toBe(true);

            // the plan did other things for a while
            const gap = rails();
            expect(gap.waitsForLone(run(0, 60))).toBe(true);
            expect(gap.waitsForLone(run(5000, 5060))).toBe(true);

            const own = { ...failed, code: 'too-strong' } as TaskResult;
            expect(rails().waitsForLone(run(0, 60, { result: own }))).toBe(false);
            const fought = { ...failed, code: 'fight-too-long' } as TaskResult;
            expect(rails().waitsForLone(run(0, 60, { result: fought }))).toBe(false);
            expect(rails().waitsForLone(run(0, 60, { after: 'b' }))).toBe(false);
        });

        test('the wait has a total, which hits and other phases do not start again but progress does', async () => {
            const p = phase(train, {}, { lone: true });
            const lost = { status: 'failed', reason: `gone${OTHERS_THERE}`, xpGained: {} } as unknown as TaskResult;
            /** The tick a wait of 100-tick runs ends at, each with `xp`; `stage` is the plan's progress at a tick. */
            const endsAt = (xp: number, stage: (tick: number) => string) => {
                const rails = new Rails(plan([p]), {}, BASE.build());
                const at = (tick: number) =>
                    RIVAL.skill('Woodcutting', 60, (tick / 100) * xp)
                        .tick(tick)
                        .build();
                for (let tick = 0; tick < 20_000; tick += 100) {
                    const progress = { before: stage(tick), after: stage(tick) };
                    const run = { phase: p, result: lost, decision: 'retry' as const, phaseUntil: false, progress };
                    if (rails.waitsForLone({ ...run, before: at(tick), now: at(tick + 100) }) !== true)
                        return tick + 100;
                }
                return null;
            };
            for (const xp of [4, 400, 9000]) expect(endsAt(xp, () => 'a')).toBe(LONE_TOTAL_TICKS);
            // A new stage every 1,000 ticks, come to between two of these runs.
            expect(endsAt(4, tick => `stage ${Math.floor(tick / 1000)}`)).toBeNull();
            expect(endsAt(4, tick => (tick < 2000 ? 'a' : 'b'))).toBe(2000 + LONE_TOTAL_TICKS);

            const r = await sim(
                plan([
                    phase(
                        waiting("Can't reach that"),
                        {},
                        {
                            lone: true,
                            onFail: 'continue',
                            when: v => v.runs('primary') <= v.runs('flee'),
                        },
                    ),
                    phase(waitTask, { ticks: 110 }, { name: 'flee' }),
                ]),
            );
            expect(r.result.reason).toMatch(/^primary: it came to nothing for \d+ ticks/);
        });

        test('a failure of its own lets the phase below go first when it continues, and with none it is tried again', async () => {
            const door = { lone: true, onFail: 'continue', maxFails: 1 } as const;
            const fetched = await sim(
                plan([phase(waiting('You need a key'), {}, door), phase(train, {})], v => v.lastDone('train')),
            );
            expect(selected(fetched)).toEqual(['primary', 'train']);
            const others = await sim(
                plan([phase(waiting(`gone${OTHERS_THERE}`), {}, door), phase(train, {})], v => v.runs('primary') === 3),
            );
            expect(selected(others)).toEqual(['primary', 'primary', 'primary']);
            const only = await sim(plan([phase(waiting('You need a key'), {}, door)], v => v.runs('primary') === 3));
            expect(selected(only).filter(Boolean)).toEqual(['primary', 'primary', 'primary']);
        });

        test("a boss the server refuses as another player's is waited for past the engine's refused rail", async () => {
            const TAKEN = 'Someone else is fighting that.';
            const at = { x: 3231, z: 3295 };
            const boss = world()
                .player({ at })
                .skill('Attack', 85, 0)
                .skill('Strength', 85, 0)
                .npc('Chicken', at.x + 1, at.z, { index: 5, options: ['Attack'], inCombat: true })
                .otherPlayer('Rival', 7, { x: at.x + 2, z: at.z });
            const target = { target: 'Chicken', area: { ...at, radius: 8 }, lone: true, respawnWaitTicks: 200 };
            const r = await sim(
                plan(
                    [phase(combat, target, { name: 'boss', lone: true, onFail: 'continue', maxFails: 1 })],
                    v => v.state.tick > LOST_GIVE_UP_TICKS + 120,
                ),
                {
                    timeline: [boss.build()],
                    react: a =>
                        a.type === 'interactNpc'
                            ? s =>
                                  world({ ...s, gameMessages: s.gameMessages.slice(-20) })
                                      .message(TAKEN)
                                      .build()
                            : undefined,
                },
            );
            expect(r.runs[0]!.result.code).toBe('refused');
            expect(r.result.status).toBe('done');
        }, 20_000);

        test('runs cut short by their until, chop and fight in turn, are not idle', async () => {
            const r = await waited(plan([turn('fight', 'chop'), turn('chop', 'fight')]), RIVAL);
            expect(r.result.reason).toMatch(/other players had it/);
            expect(selected(r).length).toBeGreaterThan(20);
        });
    });

    test('that wait leaves a phase that continues to its maxFails, and to the phase below', async () => {
        const r = await sim(
            plan([
                phase(waiting(`none left${OTHERS_THERE}`), {}, { onFail: 'continue', maxFails: 2 }),
                phase(train, {}),
            ]),
        );
        expect(selected(r)).toEqual(['primary', 'train', 'primary']);
    });

    test('a done run clears the failure count', async () => {
        // Without the reset the second failure (the 4th run) would end the plan.
        const outcomes: Outcome[] = [{ fail: 'busy' }, { done: 'did it' }, { fail: 'busy' }];
        const r = await sim(
            plan([phase(scripted('primary', outcomes), {}, { onFail: 'continue', maxFails: 2 }), phase(train, {})]),
        );
        expect(selected(r)).toEqual(['primary', 'train', 'primary', 'primary', 'train', 'primary']);
        expect(r.result.reason).toBe('primary failed 2 times in a row: try: busy');
    });

    test("'retry' runs the failed phase again, with no other phase between, and the plan goes on", async () => {
        const outcomes: Outcome[] = [{ fail: 'busy' }, { fail: 'busy' }, { done: 'did it' }];
        const r = await sim(
            plan(
                [
                    phase(scripted('primary', outcomes), {}, { onFail: 'retry', when: v => v.last?.status !== 'done' }),
                    phase(train, {}),
                ],
                v => v.runs('train') >= 1,
            ),
        );
        expect(selected(r)).toEqual(['primary', 'primary', 'primary', 'train']);
        expect(r.result.status).toBe('done');
    });

    test("'retry' leaves the choice to selection: a phase above whose when holds still wins", async () => {
        const r = await sim(
            plan(
                [
                    phase(train, {}, { when: v => v.last?.status === 'failed' }),
                    phase(scripted('primary', [{ fail: 'busy' }]), {}, { onFail: 'retry' }),
                ],
                v => v.runs('train') >= 2,
            ),
        );
        expect(selected(r)).toEqual(['primary', 'train', 'primary', 'train']);
        expect(r.result.status).toBe('done');
    });

    test("'retry' fails the plan at maxFails in a row; a done run resets the count", async () => {
        const always = await sim(
            plan([phase(scripted('primary', [{ fail: 'busy' }]), {}, { onFail: 'retry', maxFails: 2 })]),
        );
        expect(selected(always)).toEqual(['primary', 'primary']);
        expect(always.result).toMatchObject({ status: 'failed', reason: 'primary failed 2 times in a row: try: busy' });
        // Without the reset the third run (the second failure) would end the plan.
        const outcomes: Outcome[] = [{ fail: 'busy' }, { done: 'did it' }, { fail: 'busy' }];
        const reset = await sim(plan([phase(scripted('primary', outcomes), {}, { onFail: 'retry', maxFails: 2 })]));
        expect(selected(reset)).toEqual(['primary', 'primary', 'primary', 'primary']);
        expect(reset.result.reason).toBe('primary failed 2 times in a row: try: busy');
    });

    test("'retry' counts its failures across another phase's done runs: only its own done clears them", async () => {
        const r = await sim(
            plan([
                phase(train, {}, { when: v => v.last?.phase !== 'train' }),
                phase(busy(), {}, { onFail: 'retry', maxFails: 3 }),
            ]),
        );
        expect(selected(r)).toEqual(['train', 'primary', 'train', 'primary', 'train', 'primary']);
        expect(r.result).toMatchObject({ status: 'failed', reason: 'primary failed 3 times in a row: try: busy' });
    });

    describe('identical preflight refusals', () => {
        test('the same refusal twice in a row fails the plan, though onFail retries and maxFails is high', async () => {
            const r = await sim(
                plan([phase(refusing('primary', ['no prayer points']), {}, { onFail: 'retry', maxFails: 10 })]),
            );
            expect(selected(r)).toEqual(['primary', 'primary']);
            expect(r.result).toMatchObject({
                status: 'failed',
                code: 'preflight',
                reason: 'primary refused at preflight twice in a row: no prayer points',
            });
        });

        test('it holds under continue, with another phase between the refusals', async () => {
            const r = await sim(
                plan([
                    phase(refusing('primary', ['no food']), {}, { onFail: 'continue', maxFails: 10 }),
                    phase(train, {}),
                ]),
            );
            expect(selected(r)).toEqual(['primary', 'train', 'primary']);
            expect(r.result.reason).toBe('primary refused at preflight twice in a row: no food');
        });

        test('a different reason, or a run in between that was not a refusal, starts the count again', async () => {
            const differs = await sim(
                plan([
                    phase(refusing('primary', ['no food', 'no axe', 'no pack']), {}, { onFail: 'retry', maxFails: 3 }),
                ]),
            );
            expect(selected(differs)).toEqual(['primary', 'primary', 'primary']);
            expect(differs.result.reason).toBe('primary failed 3 times in a row: preflight: no pack');
            const recovered = await sim(
                plan([phase(refusing('primary', ['no food', null, 'no food']), {}, { onFail: 'retry', maxFails: 9 })]),
            );
            // refusal, a done run, a refusal: not in a row, so the plan runs on to the next refusal
            expect(selected(recovered)).toEqual(['primary', 'primary', 'primary', 'primary']);
            expect(recovered.result.reason).toBe('primary refused at preflight twice in a row: no food');
        });

        test('non-preflight failures still retry up to maxFails', async () => {
            const r = await sim(plan([phase(busy(), {}, { onFail: 'retry', maxFails: 4 })]));
            expect(selected(r)).toHaveLength(4);
            expect(r.result.reason).toBe('primary failed 4 times in a row: try: busy');
        });

        test("a preflight refusal under onFail 'fail' ends the plan with code preflight; another failure has none", async () => {
            const refused = await sim(plan([phase(refusing('primary', ['no food']), {})]));
            expect(refused.result).toMatchObject({ status: 'failed', code: 'preflight' });
            const other = await sim(plan([phase(busy(), {})]));
            expect(other.result.reason).toBe('primary: try: busy');
            expect(other.result.code).toBeUndefined();
        });
    });

    test('the function form may return retry; a death still ends the plan', async () => {
        const r = await sim(
            plan([phase(scripted('primary', [{ fail: 'busy' }]), {}, { onFail: () => 'retry', maxFails: 2 })]),
        );
        expect(selected(r)).toEqual(['primary', 'primary']);
        expect(r.result.reason).toBe('primary failed 2 times in a row: try: busy');
        const timeline = BASE.series(10, (w, i) => (i === 4 ? w.message('Oh dear, you are dead!') : w));
        const died = await sim(plan([phase(watch, {}, { onFail: () => 'retry', maxFails: 9 })]), { timeline });
        expect(died.result.reason).toStartWith('watch: died');
        expect(selected(died)).toEqual(['watch']);
    });

    test("a plan's defaults apply to phases without their own onFail or maxFails; a phase's own wins", async () => {
        const byDefault = await sim(withDefaults([phase(busy(), {})]));
        expect(selected(byDefault)).toEqual(['primary', 'primary']);
        expect(byDefault.result.reason).toBe('primary failed 2 times in a row: try: busy');
        const ownOnFail = await sim(withDefaults([phase(busy(), {}, { onFail: 'fail' })]));
        expect(ownOnFail.result).toMatchObject({ status: 'failed', reason: 'primary: try: busy' });
        const ownMax = await sim(withDefaults([phase(busy(), {}, { maxFails: 4 })]));
        expect(ownMax.result.reason).toBe('primary failed 4 times in a row: try: busy');
    });

    test('phase-end names the onFail decision of a failed run, and none for a done one', async () => {
        const outcomes: Outcome[] = [{ fail: 'busy' }, { done: 'did it' }];
        const retried = await sim(
            plan([phase(scripted('primary', outcomes), {}, { onFail: 'retry' })], v => v.runs('primary') >= 2),
        );
        expect(decisions(retried)).toEqual(['failed retry', 'done -']);
        expect(decisions(await failsUntil(2))).toEqual(['failed continue', 'done -', 'failed continue']);
        const failed = await sim(plan([phase(scripted('broken', [{ fail: 'broke' }]), {})]));
        expect(decisions(failed)).toEqual(['failed fail']);
    });

    test('a plan that died ends in the tick after: a run started then is not ended by the same death', async () => {
        const alive = BASE.series(20, w => w);
        const { gameMessages } = BASE.tick(alive[4]!.tick).message('Oh dear, you are dead!').build();
        const timeline = alive.map((s, i) => (i >= 4 ? { ...s, gameMessages } : s));
        const died = await sim(plan([phase(watch, {})]), { timeline });
        expect(died.result.code).toBe('died');
        const stops = [{ kind: 'ticks' as const, ticks: 5 }];
        const next = await sim(plan([phase(watch, {})]), { driver: died.driver, stops });
        expect(next.runs[0]!.result.reason).not.toContain('died');
    });

    test('a death in a phase ends the plan failed, whatever its onFail and maxFails', async () => {
        const timeline = BASE.series(10, (w, i) => (i === 4 ? w.message('Oh dear, you are dead!') : w));
        const r = await sim(plan([phase(watch, {}, { onFail: 'continue', maxFails: 9 }), phase(train, {})]), {
            timeline,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith('watch: died');
        expect(r.result.reason).not.toContain('interrupt:death');
        expect(selected(r)).toEqual(['watch']);
        expect(r.runs[0]!.result.endedBy).toBe('interrupt:death');
        const fn = await sim(plan([phase(watch, {}, { onFail: () => 'continue' }), phase(train, {})]), { timeline });
        expect(fn.result.reason).toStartWith('watch: died');
    });

    test('a respawn seen between two phase runs ends the plan failed', async () => {
        const timeline = BASE.series(12, (w, i) =>
            i < 1 ? w : world({ ...w.build(), player: { ...w.build().player!, respawnCount: 1 } }),
        );
        const r = await sim(
            plan([phase(train, {})], v => v.runs('train') >= 3),
            { timeline },
        );
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith('died between phases (1 respawn since the plan started); last: train done');
        expect(selected(r)).toEqual(['train']);
    });

    test('a respawn from before the plan started is not this plan', async () => {
        const base = BASE.build();
        const timeline = [{ ...base, player: { ...base.player!, respawnCount: 2 } }];
        const r = await sim(
            plan([phase(train, {})], v => v.runs('train') >= 2),
            { timeline },
        );
        expect(r.result.status).toBe('done');
    });

    test('an error phase ends the plan error, whatever its onFail', async () => {
        const thrower = defineTask({
            name: 'thrower',
            description: 'plan test',
            params: z.object({}),
            steps: [
                {
                    name: 'boom',
                    when: () => true,
                    run: () => {
                        throw new Error('bug');
                    },
                },
            ],
        });
        const r = await sim(plan([phase(thrower, {}, { onFail: 'continue' })]));
        expect(r.result).toMatchObject({ status: 'error', reason: 'thrower: boom threw: bug' });
    });
});
