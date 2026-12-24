// Which phase the runner picks, and with what params.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { definePlan, isPlan, phase, type PlanView, type PlanDef, planParams, type Predicate } from '../../../lib/plan';
import { QUEST_TAB_REQUIRED } from '../../../lib/quests';
import { defineTask } from '../../../lib/task';
import prayer99 from '../../../plans/prayer-99';
import babyBluesPrayer from '../../../plans/baby-blues-prayer';
import woodcutting from '../../../tasks/woodcutting';
import { BASE, chop, burn, train, scripted, failing, plan, sim, selected, chopBurn, needs, reasons } from './tasks';

/** Burns any logs held, else chops. */
const burnAny = (until: Predicate) => plan([phase(burn, {}, { when: v => v.inv('logs') > 0 }), phase(chop, {})], until);

describe('phase and definePlan', () => {
    test('phase names itself after its task, and leaves maxFails to the runner unless told', () => {
        const p = phase(chop, {});
        expect(p.name).toBe('chop');
        expect(p.maxFails).toBeUndefined();
        const named = phase(chop, { tree: 'oak' }, { name: 'oaks', maxFails: 1, onFail: 'continue' });
        expect(named).toMatchObject({ name: 'oaks', maxFails: 1, onFail: 'continue', params: { tree: 'oak' } });
    });

    test("phase type-checks params against the task's schema", () => {
        const ok = phase(woodcutting, { tree: 'oak', onFull: 'stop', area: { x: 3195, z: 3220, radius: 12 } });
        // @ts-expect-error: woodcutting has no cedar tree
        const bad = phase(woodcutting, { tree: 'cedar' });
        expect(ok.task).toBe(woodcutting);
        expect(bad.params).toEqual({ tree: 'cedar' });
    });

    test('definePlan refuses no phases, a bad name and a phase name used twice', () => {
        expect(() => definePlan({ name: 'empty', phases: [] })).toThrow('has no phases');
        expect(() => definePlan({ name: 'Chop Burn', phases: [phase(chop, {})] })).toThrow('must match');
        expect(() => definePlan({ name: 'twice', phases: [phase(chop, {}), phase(chop, { tree: 'oak' })] })).toThrow(
            'used twice: chop',
        );
        expect(() =>
            definePlan({ name: 'twice', phases: [phase(chop, {}), phase(chop, { tree: 'oak' }, { name: 'oaks' })] }),
        ).not.toThrow();
    });

    test('isPlan recognises only what definePlan returned', () => {
        const def = { name: 'p', phases: [phase(chop, {})] };
        expect(isPlan(definePlan(def))).toBe(true);
        expect(isPlan(def)).toBe(false);
        expect(isPlan(null)).toBe(false);
    });
});

describe('selection', () => {
    test('the first phase whose when holds runs; a phase without a when always applies', async () => {
        const holding = await sim(
            burnAny(v => v.runs('chop') > 0),
            { timeline: [BASE.inv('Logs', 2).build()] },
        );
        expect(selected(holding)).toEqual(['burn', 'chop']);
        const empty = await sim(burnAny(v => v.runs('burn') > 0));
        expect(selected(empty)).toEqual(['chop', 'burn']);
    });

    test('a phase whose until already holds is passed over', async () => {
        const r = await sim(
            plan([phase(chop, {}, { until: v => v.inv('Bones') >= 24 }), phase(train, {})], v => v.runs('train') > 0),
        );
        expect(selected(r)).toEqual(['train']);
        expect(r.result.status).toBe('done');
    });

    test('v.quest reads the quest tab; the plan ends when v.questDone holds', async () => {
        const seen: string[] = [];
        const def = plan(
            [
                phase(
                    train,
                    {},
                    {
                        when: v => {
                            seen.push(v.quest('imp'));
                            return true;
                        },
                    },
                ),
            ],
            v => v.questDone('imp'),
        );
        const r = await sim(def, {
            timeline: [
                BASE.quests({}).build(),
                BASE.quests({ imp: 'started' }).build(),
                BASE.quests({ imp: 'done' }).build(),
            ],
        });
        expect(r.result.status).toBe('done');
        expect(seen[0]).toBe('none');
    });

    test('a quest already done passes the plan before any phase', async () => {
        const r = await sim(
            plan([phase(train, {})], v => v.questDone('runemysteries')),
            { timeline: [BASE.quests({ runemysteries: 'done' }).build()] },
        );
        expect(r.result.status).toBe('done');
        expect(r.runs).toEqual([]);
    });

    test('a state with no quest tab reads none', async () => {
        const seen: string[] = [];
        const r = await sim(
            plan(
                [
                    phase(
                        train,
                        {},
                        {
                            when: v => {
                                seen.push(v.quest('imp'));
                                return true;
                            },
                        },
                    ),
                ],
                v => v.runs('train') > 0 && !v.questDone('imp'),
            ),
        );
        expect(r.result.status).toBe('done');
        expect(seen[0]).toBe('none');
    });

    test('QUEST_TAB_REQUIRED fails a plan on a state with no quest tab, but a done quest ends it first', async () => {
        const def = needs({ ...QUEST_TAB_REQUIRED }, v => v.questDone('imp'));
        const blind = await sim(def);
        expect(blind.result).toMatchObject({ status: 'failed', reason: 'plan requires quest tab (state.questTab)' });
        expect(blind.runs).toEqual([]);
        const done = await sim(def, { timeline: [BASE.quests({ imp: 'done' }).build()] });
        expect(done.result.status).toBe('done');
    });

    test('no applicable phase fails the plan, logging what the selection saw', async () => {
        const r = await sim(plan([phase(burn, {}, { when: v => v.inv('Logs') > 0 })]));
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('no phase applies');
        expect(r.result.code).toBe('no-phase');
        expect(r.runs).toEqual([]);
        expect(r.events.find(e => e.type === 'select')).toEqual({
            type: 'select',
            phase: null,
            checks: { burn: 'when false' },
            reads: { burn: { "inv('Logs')": 0 } },
            last: null,
            inventory: { Bones: 24 },
            free: 4,
            bank: null,
        });
    });

    test('no applicable phase after a skipped failure names the last run, and the log what each phase answered', async () => {
        const r = await sim(
            plan([
                phase(scripted('primary', [{ fail: 'busy' }]), {}, { onFail: 'continue' }),
                phase(burn, {}, { when: v => v.inv('Logs') > 0 }),
            ]),
        );
        expect(r.result).toMatchObject({
            status: 'failed',
            reason: 'no phase applies (last: primary failed: try: busy)',
        });
        const selects = r.events.filter(e => e.type === 'select');
        expect(selects.map(e => e.checks)).toEqual([
            { primary: 'chosen' },
            { primary: 'skipped: failed last', burn: 'when false' },
        ]);
        expect(selects.map(e => e.last)).toEqual([
            null,
            { phase: 'primary', status: 'failed', reason: 'try: busy', endedBy: 'try' },
        ]);
    });
});

describe('rateSkill', () => {
    const fails = { never: () => false };
    test('the start event carries method and rateSkill', async () => {
        const def = definePlan({
            name: 'test-plan',
            method: 'baby-blue-dragons-taverley',
            rateSkill: 'Prayer',
            phases: [phase(train, {})],
            requires: fails,
        });
        const r = await sim(def);
        expect(r.events[0]).toMatchObject({ type: 'start', method: 'baby-blue-dragons-taverley', rateSkill: 'Prayer' });
    });
    test('a plan without it records none', async () => {
        const r = await sim(needs(fails));
        expect(r.events[0]).not.toHaveProperty('rateSkill');
    });
    test('the prayer plans name Prayer', () => {
        expect(prayer99.rateSkill).toBe('Prayer');
        expect(babyBluesPrayer.rateSkill).toBe('Prayer');
    });
});

describe('a producer and a consumer', () => {
    test('cycle chop -> burn twice, each phase run a part of the plan', async () => {
        const r = await sim(chopBurn(v => v.runs('burn') >= 2));
        expect(selected(r)).toEqual(['chop', 'burn', 'chop', 'burn']);
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('plan until met');
        expect(r.runs.map(x => x.result.reason)).toEqual([
            'full: inventory full',
            'out: no logs left',
            'full: inventory full',
            'out: no logs left',
        ]);
        expect(r.runs.map(x => x.result.partOf)).toEqual(['plan-1', 'plan-1', 'plan-1', 'plan-1']);
        expect(r.result.xpGained).toEqual({ Woodcutting: 200, Firemaking: 320 });
    });
});

describe('computed params and counts', () => {
    /** Ends done, with its `say` param as the reason. */
    const echo = defineTask({
        name: 'echo',
        description: 'plan test echo',
        params: z.object({ say: z.string() }),
        steps: [{ name: 'echo', when: () => true, run: ctx => ({ done: ctx.params.say }) }],
    });

    test('a phase whose params are a function gets them computed from the view that chose it', async () => {
        const r = await sim(
            plan(
                [
                    phase(echo, v => ({ say: `bones ${v.inv('Bones')}` }), { when: v => v.runs('echo') < 2 }),
                    phase(train, {}),
                ],
                v => v.runs('train') > 0,
            ),
        );
        expect(reasons(r).slice(0, 2)).toEqual(['echo: bones 24', 'echo: bones 24']);
        // The plan's params show the phase as computed, not as a guess.
        expect(planParams(plan([phase(echo, () => ({ say: 'x' }))])).phases[0]!.params).toBe('computed');
    });

    test('a computed params that does not parse ends that phase run in error when it is chosen', async () => {
        const r = await sim(plan([phase(echo, (() => ({ say: 5 })) as never)]));
        expect(r.result.status).toBe('error');
    });

    test('the counts a phase names are kept by the plan and read with v.count, whatever the run ended in', async () => {
        const seen: number[] = [];
        const r = await sim(
            plan(
                [
                    phase(
                        failing('flaky'),
                        {},
                        { onFail: 'continue', counts: () => ['flaky'], when: v => v.count('flaky') < 2 },
                    ),
                    phase(
                        train,
                        {},
                        {
                            when: v => {
                                seen.push(v.count('flaky'));
                                return true;
                            },
                        },
                    ),
                ],
                v => v.runs('train') > 1,
            ),
        );
        expect(r.result.status).toBe('done');
        expect(seen.includes(2)).toBe(true);
        expect(selected(r).filter(p => p === 'flaky')).toHaveLength(2);
    });
});

/** What each phase's run is given, for a plan with `spells` and two phases, the second refusing. */
async function leavesGiven(spells: PlanDef['spells']) {
    const inputs: unknown[] = [];
    const def = definePlan({
        name: 'test-plan',
        phases: [
            phase(scripted('far', [{ done: 'there' }]), {}, { when: v => v.runs('far') === 0 }),
            phase(scripted('stay', [{ done: 'there' }]), {}, { when: v => v.runs('stay') === 0, spells: false }),
        ],
        ...(spells !== undefined && { spells }),
    });
    await sim(def, {
        phaseRun: (run, given) => {
            inputs.push(given?.walkSpells);
            return run;
        },
    });
    return inputs;
}

describe('the leave to cast (PlanDef.spells)', () => {
    test('each phase gets what a cast must leave, added up and counted at its start; one that refuses gets none', async () => {
        const keep = [(v: PlanView) => ({ 'Law rune': v.inv('Bones') }), () => ({ 'Law rune': 10, 'Fire rune': 4 })];
        expect(await leavesGiven({ keep })).toEqual([{ keep: { 'Law rune': 34, 'Fire rune': 4 } }, undefined]);
        expect(await leavesGiven({})).toEqual([{ keep: {} }, undefined]);
    });
    test('a plan without it, or refusing, gives none', async () => {
        for (const spells of [undefined, false] as const)
            expect(await leavesGiven(spells)).toEqual([undefined, undefined]);
    });
});
