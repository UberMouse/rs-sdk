// The rails that end a plan which gets nowhere (lib/plan/rails.ts).
import { describe, expect, test } from 'bun:test';
import type { ShelfLack } from '../../../lib/restock';
import { z } from 'zod/v4';
import { send, wait } from '../../../core/op';
import {
    definePlan,
    type Phase,
    phase,
    type PlanView,
    type PhaseOptions,
    type PlanDef,
    type PlanResult,
    type Predicate,
} from '../../../lib/plan';
import { COMBAT_FLAG_TICKS } from '../../../lib/combat-flag';
import { DEFAULT_MAX_NO_PROGRESS_DONES } from '../../../lib/plan/rails';
import { QUESTS } from '../../../lib/quests';
import { defineTask, type Outcome } from '../../../lib/task';
import waitTask from '../../../tasks/wait';
import { act } from '../../core/fixtures';
import type { PlanSimulation } from '../../simulate';
import { BASE, SPOTS, chop, train, scripted, failing, glance, plan, sim, selected } from './tasks';

/** Walks to a spot, gaining nothing. */
const move = defineTask({
    name: 'move',
    description: 'plan test walk',
    params: z.object({ to: z.enum(['east', 'west']) }),
    steps: [
        {
            name: 'move',
            when: () => true,
            *run(ctx) {
                const x = SPOTS[ctx.params.to];
                if (ctx.state().player?.worldX === x) return { done: 'there' };
                yield* send(act(`move ${ctx.params.to}`));
                yield* wait('arrived', s => s.player?.worldX === x, 5);
                return { done: 'arrived' };
            },
        },
    ],
});

/** Loses a hit point and ends: an HP change and nothing else. */
const rest = defineTask({
    name: 'rest',
    description: 'plan test hp only',
    params: z.object({}),
    steps: [
        {
            name: 'rest',
            when: () => true,
            *run(ctx) {
                const hp = ctx.state().player?.hp;
                yield* send(act('rest'));
                yield* wait('hp', s => s.player?.hp !== hp, 5);
                return { done: 'rested' };
            },
        },
    ],
});

const NEVER = () => false;

const NO_PROGRESS = 'phases make no progress (no XP, and each ended where it started or in a state seen since)';

/** Buys and banks in turn with no XP, an unchanged pack and no move: only `progress` can say it gets anywhere. */
const stocking = (progress?: PlanDef['progress']) =>
    sim({
        ...plan(
            [
                phase(scripted('buy', [{ done: 'bought' }]), {}, { when: v => v.runs('buy') <= v.runs('bank') }),
                phase(scripted('bank', [{ done: 'banked' }]), {}),
            ],
            v => v.runs('bank') >= 6,
        ),
        ...(progress && { progress }),
    });

/** The patience each run of a purchase at a bare shelf was given, by a plan that asks for 1,050 ticks and tries it three times. */
const patiences = async (more: Partial<PlanDef>, waitsOut?: true) => {
    const seen: unknown[] = [];
    const line = { shop: 'Bob', item: 'Hammer', short: 1, each: 500 };
    const counter = defineTask({
        name: 'shop',
        description: 'plan test shop',
        outcomes: { 'sold-out': 'the shelf was empty' },
        params: z.object({ patience: z.number().default(100) }),
        diagnostics: () => ({ diagnostics: { soldOut: [line] } }),
        steps: [
            {
                name: 'buy',
                when: () => true,
                run: ctx => (seen.push(ctx.params.patience), { fail: 'out', code: 'sold-out' as const }),
            },
        ],
    });
    const def = definePlan({
        name: 'test-plan',
        phases: [phase(counter, { patience: 1_050 }, { onFail: 'retry', maxFails: 3 })],
        ...more,
    });
    await sim(def, waitsOut && { waitsOut });
    return seen;
};

/** What a plan that ends on `task`, or on what comes `after`, says was sold out. */
const soldOutAfter = async (
    task: Phase['task'],
    more: PhaseOptions,
    after: Phase[] = [],
): Promise<Pick<PlanResult, 'soldOut' | 'atCounter'>> => {
    const { result } = await sim(plan([phase(task, {}, { name: 'shop', ...more }), ...after], NEVER));
    return { soldOut: result.soldOut, atCounter: result.atCounter };
};

// A Guard steps beside the bot on every tick 9 mod 10 of the first 100, then stays: outside the idle signature.
const guardEvery10 = BASE.series(100, (w, i) => (i % 10 === 9 ? w.npcBeside('Guard') : w));

const guardBeside = (v: PlanView) => v.npcs('Guard', 1) > 0;

// Coins fall every tick (a buy that never lands), so the idle rail sees a new state each pass.
const spending = (extra: (w: typeof BASE, i: number) => typeof BASE = w => w) =>
    BASE.series(2000, (w, i) => extra(w.inv('Coins', 5000 - i, { id: 995 }), i));

/** The client's combat flag up until tick `up`, with nothing attacking. */
const flagged = (up: number, last = 30) => BASE.series(last, (w, i) => w.player({ inCombat: i < up }));

const flagWaits = (r: PlanSimulation) => r.events.filter(e => e.type === 'flag-wait');

describe('rails', () => {
    const noop = scripted('noop', [{ done: 'nothing to do' }]);
    const handBack = [phase(noop, {}, { name: 'a', when: v => v.last?.phase !== 'a' }), phase(noop, {}, { name: 'b' })];

    const NOTHING = 'nothing left to do';

    test('phases that finish and change nothing end the plan done after maxIdlePhases in a row', async () => {
        const r = await sim(plan(handBack));
        expect(r.result).toMatchObject({ status: 'done', reason: `${NOTHING}: a, b done (try: nothing to do)` });
        const longer = await sim(plan(handBack), { maxIdlePhases: 5 });
        expect(selected(longer)).toEqual(['a', 'b', 'a', 'b', 'a']);
        expect(longer.result.status).toBe('done');
        // a plan may set its own
        expect(selected(await sim({ ...plan(handBack), maxIdlePhases: 5 }))).toHaveLength(5);
    });

    describe('the combat flag left up by a fight that is over', () => {
        // Reads the raw flag, as a condition that is not a plan's own may.
        const gather = phase(chop, {}, { when: v => !v.state.player!.combat.inCombat && !v.full });

        test('is waited out before the plan ends with no phase, and before it ends idle', async () => {
            const blocked = await sim(
                plan([gather], v => v.full),
                { timeline: flagged(12) },
            );
            expect(blocked.result).toMatchObject({ status: 'done', reason: 'plan until met' });
            expect(flagWaits(blocked)).toEqual([expect.objectContaining({ ticks: 12 })]);
            const idle = await sim(
                plan([gather, phase(noop, {}, { name: 'idle' })], v => v.full),
                { timeline: flagged(12) },
            );
            expect(idle.result).toMatchObject({ status: 'done', reason: 'plan until met' });
            expect(flagWaits(idle)).toHaveLength(1);
        });

        test('is waited out once: a flag that stays up ends the plan', async () => {
            const r = await sim(
                plan([gather], v => v.full),
                { timeline: flagged(Infinity, 60) },
            );
            expect(r.result).toMatchObject({ status: 'failed', code: 'no-phase' });
            expect(flagWaits(r)).toEqual([expect.objectContaining({ ticks: COMBAT_FLAG_TICKS })]);
        });

        test('is not waited out under attack', async () => {
            const r = await sim(
                plan([gather], v => v.full),
                { timeline: [BASE.player({ inCombat: true }).npcBeside('Goblin', { attacking: true }).build()] },
            );
            expect(r.result).toMatchObject({ status: 'failed', code: 'no-phase' });
            expect(flagWaits(r)).toEqual([]);
        });
    });

    describe('a phase that ends done with no progress', () => {
        const buy = scripted('buy', [{ done: 'talked, 3 choices made' }]);
        const onceMore = (n: number) =>
            plan([phase(buy, {}, { name: 'boots-buy', when: v => v.runs('boots-buy') < n })]);
        // The quest tab shows tick i in base 3 over the first quests (none, started, done), so it differs every tick.
        const questIds = Object.keys(QUESTS).slice(0, 6);
        const tabAt = (w: typeof BASE, i: number) =>
            w.quests(
                Object.fromEntries(
                    questIds.flatMap((id, k) => {
                        const d = Math.floor(i / 3 ** k) % 3;
                        return d === 0 ? [] : [[id, d === 1 ? 'started' : 'done'] as const];
                    }),
                ),
            );

        test('is stuck after the default cap, naming the phase, the count and the last reason', async () => {
            const r = await sim(plan([phase(buy, {}, { name: 'boots-buy' })]), { timeline: spending() });
            expect(r.result).toMatchObject({
                status: 'stuck',
                reason: `boots-buy ended done ${DEFAULT_MAX_NO_PROGRESS_DONES} times in a row with no progress (last: try: talked, 3 choices made)`,
            });
            expect(selected(r)).toHaveLength(DEFAULT_MAX_NO_PROGRESS_DONES);
        });

        test('maxNoProgressDones sets the cap', async () => {
            const r = await sim(plan([phase(buy, {}, { name: 'boots-buy' })]), {
                timeline: spending(),
                maxNoProgressDones: 3,
            });
            expect(r.result.status).toBe('stuck');
            expect(r.result.reason).toStartWith('boots-buy ended done 3 times in a row');
            expect(selected(r)).toHaveLength(3);
        });

        test('a quest tab that changes each pass is progress; without that change it is stuck', async () => {
            const moving = await sim(onceMore(12), {
                timeline: spending((w, i) => tabAt(w, i)),
                maxIdlePhases: 99,
            });
            expect(moving.result.reason).not.toMatch(/with no progress/);
            expect(selected(moving).filter(Boolean)).toHaveLength(12);
            const still = await sim(onceMore(12), { timeline: spending(), maxIdlePhases: 99 });
            expect(still.result.status).toBe('stuck');
        });

        test('an item arriving each pass is progress', async () => {
            const r = await sim(onceMore(12), {
                timeline: spending((w, i) => w.inv('Feather', i + 1, { id: 314 })),
                maxIdlePhases: 99,
            });
            expect(r.result.reason).not.toMatch(/with no progress/);
            expect(selected(r).filter(Boolean)).toHaveLength(12);
        });

        test('gaining XP each pass is progress', async () => {
            const r = await sim(onceMore(12), {
                timeline: spending((w, i) => w.skill('Woodcutting', 1, i * 10)),
                maxIdlePhases: 99,
            });
            expect(r.result.reason).not.toMatch(/with no progress/);
            expect(selected(r).filter(Boolean)).toHaveLength(12);
        });

        test('alternating with another phase is not counted', async () => {
            const other = scripted('other', [{ done: 'x' }]);
            const alt = plan([
                phase(buy, {}, { name: 'a', when: v => v.last?.phase !== 'a' && v.runs('a') < 20 }),
                phase(other, {}, { name: 'b', when: v => v.runs('b') < 20 }),
            ]);
            const r = await sim(alt, { timeline: spending(), maxIdlePhases: 99 });
            expect(r.result.reason).not.toMatch(/with no progress/);
            expect(selected(r).filter(n => n === 'a')).toHaveLength(20);
        });

        test('a failed, retried run in between resets the count', async () => {
            const flaky = scripted('flaky', [
                ...Array.from({ length: 5 }, (): Outcome => ({ done: 'ok' })),
                { fail: 'hiccup' },
                ...Array.from({ length: 5 }, (): Outcome => ({ done: 'ok' })),
            ]);
            const r = await sim(
                definePlan({
                    name: 'test-plan',
                    phases: [phase(flaky, {}, { name: 'f', when: v => v.runs('f') < 11, onFail: 'retry' })],
                }),
                { timeline: spending(), maxIdlePhases: 99 },
            );
            expect(r.result.reason).not.toMatch(/with no progress/);
            expect(selected(r).filter(Boolean)).toHaveLength(11);
        });
    });

    test('out of work with the plan until unmet is failed with code plan-idle', async () => {
        const r = await sim(plan(handBack, v => v.inv('Logs') > 99));
        expect(r.result).toMatchObject({
            status: 'failed',
            code: 'plan-idle',
            ranOut: true,
            reason: `${NOTHING}: a, b done (try: nothing to do); plan until not met`,
        });
        expect(r.events.find(e => e.type === 'result')!.code).toBe('plan-idle');
    });

    test('a purchase that went short waits at the counter once a plan run, whatever its retries', async () => {
        expect(await patiences({})).toEqual([1_050, 0, 0]);
        expect(await patiences({}, true)).toEqual([100, 0, 0]);
        expect(await patiences({ mayLogOut: () => false }, true)).toEqual([1_050, 1_050, 1_050]);
    });

    test('what a shelf was out of is told where the plan ended for want of it, and gone once it came', async () => {
        const line = { shop: 'Bob', item: 'Hammer', short: 1, each: 500 };
        /** Fails, the shelf empty but on its runs from `from` on. */
        const shopping = (from = Infinity, more: Partial<ShelfLack> = {}) => {
            let runs = 0;
            return defineTask({
                name: 'shopping',
                description: 'plan test shop',
                outcomes: { 'sold-out': 'the shelf was empty' },
                params: z.object({}),
                diagnostics: () => (runs < from ? { diagnostics: { soldOut: [{ ...line, ...more }] } } : {}),
                steps: [
                    {
                        name: 'shop',
                        when: () => true,
                        run: () =>
                            ++runs < from ? { fail: 'sold out', code: 'sold-out' as const } : { done: 'bought' },
                    },
                ],
            });
        };
        const once: PhaseOptions = { when: v => v.runs('shop') < 2 };
        expect(await soldOutAfter(shopping(), {})).toEqual({ soldOut: [line], atCounter: true });
        expect(
            await soldOutAfter(shopping(), { ...once, onFail: 'continue' }, [phase(noop, {}, { name: 'n' })]),
        ).toMatchObject({ soldOut: [line] });
        expect(await soldOutAfter(shopping(2), { ...once, onFail: 'retry' })).toEqual({});
        // a line that could be done without is what a plan ends for under a dead end's name, or at that counter alone
        const spare = shopping(Infinity, { optional: true });
        const later: [PhaseOptions, Phase[]] = [
            { when: v => v.runs('shop') < 1, onFail: 'continue' },
            [phase(noop, {}, { name: 'n' })],
        ];
        expect(await soldOutAfter(spare, ...later)).toEqual({});
        expect((await soldOutAfter(shopping(), ...later)).soldOut).toHaveLength(1);
        expect((await soldOutAfter(spare, {})).soldOut).toHaveLength(1);
        const named = { ...plan([phase(spare, {}, { name: 'shop', ...later[0] }), ...later[1]], NEVER) };
        const dead = await sim({ ...named, deadEnds: { short: () => true } });
        expect(dead.result.soldOut).toHaveLength(1);
        // nor is a bot logged out where that loses something
        const kept = await sim({ ...plan([phase(shopping(), {}, { name: 'shop' })], NEVER), mayLogOut: () => false });
        expect(kept.result.soldOut).toBeUndefined();
        // another phase's failure is not for want of it
        const other = phase(failing('x'), {}, { name: 'x' });
        expect(await soldOutAfter(shopping(), { ...once, onFail: 'continue' }, [other])).toEqual({});
    });

    test('a dead end names the end, also when an idle run failed; the until goes before it', async () => {
        const looks = [
            phase(failing('shop'), {}, { name: 'look', onFail: 'continue', maxFails: 99 }),
            phase(noop, {}, { name: 'restock' }),
        ];
        const def = (until: Predicate, deadEnds: PlanDef['deadEnds']) => ({ ...plan(looks, until), deadEnds });
        const dead = await sim(def(NEVER, { NEVER, 'sold-out': v => v.runs('look') > 0 }));
        expect(dead.result).toMatchObject({ status: 'failed', code: 'plan-idle', ranOut: true, deadEnd: 'sold-out' });
        const none = await sim(def(NEVER, { NEVER }));
        expect(none.result).toMatchObject({ status: 'failed', code: 'plan-idle' });
        expect(none.result.ranOut).toBeUndefined();
        const met = await sim({ ...plan(handBack, v => v.runs('a') >= 2), deadEnds: { 'sold-out': () => true } });
        expect(met.result).toMatchObject({ status: 'done', reason: 'plan until met' });
    });

    test('a dead end names the end of a plan with no phase left as well', async () => {
        const once = plan([phase(noop, {}, { name: 'a', when: v => v.runs('a') < 1 })], NEVER);
        const dead = await sim({ ...once, deadEnds: { 'no-runes': v => v.runs('a') > 0 } });
        expect(dead.result).toMatchObject({ status: 'failed', code: 'no-phase', ranOut: true, deadEnd: 'no-runes' });
        const none = await sim({ ...once, deadEnds: { NEVER } });
        expect(none.result).toMatchObject({ status: 'failed', code: 'no-phase' });
        expect([none.result.ranOut, none.result.deadEnd]).toEqual([undefined, undefined]);
    });

    test('an until that holds by the time the rail would end the plan ends it done: plan until met', async () => {
        const fill = scripted('fill', [{ done: 'inventory full: 25 ores' }]);
        const r = await sim(
            plan([phase(fill, {}, { name: 'mining' })], v => v.runs('mining') >= 2),
            {
                maxIdlePhases: 9,
            },
        );
        expect(selected(r)).toEqual(['mining', 'mining']);
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(r.result.code).toBeUndefined();
    });

    test('a stocking loop with no XP and unchanged packs is not idle while the plan progress climbs', async () => {
        expect((await stocking(v => v.runs('bank'))).result).toMatchObject({
            status: 'done',
            reason: 'plan until met',
        });
        expect((await stocking()).result).toMatchObject({ status: 'failed', code: 'plan-idle' });
    });

    test('a progress that goes up and down is no progress: the rail still ends the plan', async () => {
        expect((await stocking(v => v.runs('bank') % 2)).result).toMatchObject({
            status: 'failed',
            code: 'plan-idle',
        });
    });

    test('phases that fail without changing anything are a stall: the plan fails', async () => {
        const r = await sim(
            plan([
                phase(failing('a'), {}, { name: 'a', when: v => v.last?.phase !== 'a', onFail: 'continue' }),
                phase(failing('b'), {}, { name: 'b', onFail: 'continue' }),
            ]),
        );
        expect(r.result).toMatchObject({ status: 'failed', code: 'plan-idle', reason: `${NO_PROGRESS}: a, b, a` });
        expect(r.result.ranOut).toBeUndefined();
    });

    test('observes runs between idle runs leave the idle run as it was: the rail still ends the plan', async () => {
        const looks = [phase(glance, {}, { when: v => v.runs('glance') < v.runs('a') + v.runs('b') }), ...handBack];
        const r = await sim(plan(looks));
        expect(selected(r)).toEqual(['a', 'glance', 'b', 'glance', 'a']);
        expect(r.result).toMatchObject({ status: 'done', reason: `${NOTHING}: a, b done (try: nothing to do)` });
    });

    test('retried failures that change nothing are left to maxFails, not the idle rail', async () => {
        const r = await sim(plan([phase(failing('a'), {}, { onFail: 'retry', maxFails: 5 })]));
        expect(selected(r)).toEqual(['a', 'a', 'a', 'a', 'a']);
        expect(r.result).toMatchObject({
            status: 'failed',
            code: 'repeat-fail',
            reason: 'a failed 5 times in a row: try: cannot',
        });
    });

    test("waits their phase's until ends are left out of the idle rail: more than three in a row run", async () => {
        const def = plan([phase(waitTask, { ticks: 50 }, { until: guardBeside })], v => v.runs('wait') >= 5);
        const r = await sim(def, { timeline: guardEvery10 });
        expect(r.runs.map(x => x.result.reason)).toEqual(Array(5).fill('until met'));
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        // The same runs of a task that does not declare `waits` are idle: the instant repeat ends the plan.
        const notWaits = { ...waitTask, waits: undefined };
        const stall = await sim(plan([phase(notWaits, { ticks: 50 }, { until: guardBeside })]), {
            timeline: guardEvery10,
        });
        expect(selected(stall)).toEqual(['wait', 'wait']);
        expect(stall.result.reason).toBe(`${NOTHING}: wait done (until met)`);
    });

    test('a wait phase whose until ends it maxWaits times in a row fails the plan', async () => {
        const def = plan([phase(waitTask, { ticks: 50 }, { until: guardBeside })]);
        const r = await sim(def, { timeline: guardEvery10, maxWaits: 3 });
        expect(selected(r)).toEqual(['wait', 'wait', 'wait']);
        expect(r.result).toMatchObject({
            status: 'failed',
            reason: 'wait waited 3 times in a row with its until met each time',
        });
    });

    test('two wait phases whose untils alternate hit the cap together', async () => {
        const waits = [
            phase(waitTask, { ticks: 50 }, { name: 'a', when: v => v.last?.phase !== 'a', until: guardBeside }),
            phase(waitTask, { ticks: 50 }, { name: 'b', until: guardBeside }),
        ];
        const r = await sim(plan(waits), { timeline: guardEvery10, maxWaits: 4 });
        expect(selected(r)).toEqual(['a', 'b', 'a', 'b']);
        expect(r.result).toMatchObject({
            status: 'failed',
            code: 'plan-idle',
            reason: 'waited 4 times in a row across a, b with their untils met each time',
        });
    });

    test('a run of another phase between until-ended waits resets the wait count', async () => {
        const other = scripted('other', [{ done: 'did it' }]);
        const def = plan(
            [
                phase(other, {}, { name: 'b', when: v => v.last?.phase === 'wait' && v.runs('wait') % 2 === 0 }),
                phase(waitTask, { ticks: 50 }, { until: guardBeside }),
            ],
            v => v.runs('wait') >= 6,
        );
        const r = await sim(def, { timeline: guardEvery10, maxWaits: 3, maxIdlePhases: 9 });
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(selected(r)).toEqual(['wait', 'wait', 'b', 'wait', 'wait', 'b', 'wait', 'wait']);
    });

    test('an observes run between until-ended waits neither counts as one nor resets the count', async () => {
        const def = plan([
            phase(glance, {}, { when: v => v.runs('glance') < v.runs('wait') }),
            phase(waitTask, { ticks: 50 }, { until: guardBeside }),
        ]);
        const r = await sim(def, { timeline: guardEvery10, maxWaits: 3 });
        expect(selected(r)).toEqual(['wait', 'glance', 'wait', 'glance', 'wait']);
        expect(r.result).toMatchObject({
            status: 'failed',
            reason: 'wait waited 3 times in a row with its until met each time',
        });
    });

    test('waits that run their ticks out with nothing changed end the plan as the rail does', async () => {
        const waits = [
            phase(waitTask, { ticks: 2 }, { name: 'a', when: v => v.last?.phase !== 'a' }),
            phase(waitTask, { ticks: 2 }, { name: 'b' }),
        ];
        const r = await sim(plan(waits));
        expect(selected(r)).toEqual(['a', 'b', 'a']);
        expect(r.result).toMatchObject({ status: 'done', reason: `${NOTHING}: a, b done (wait: waited 2 ticks)` });
    });

    test('a phase chosen again that ends done at once in the state it started in ends the plan without waiting: failed with an unmet until', async () => {
        // It fills the inventory first (a change), then is re-chosen and has nothing left to do.
        const fill = scripted('fill', [{ done: 'inventory full: 25 ores' }]);
        const r = await sim(
            plan([phase(fill, {}, { name: 'mining' })], v => v.inv('Copper ore') >= 12),
            {
                maxIdlePhases: 9,
            },
        );
        expect(selected(r)).toEqual(['mining', 'mining']);
        expect(r.result).toMatchObject({
            status: 'failed',
            code: 'plan-idle',
            ranOut: true,
            reason: `${NOTHING}: mining done (try: inventory full: 25 ores); plan until not met`,
        });
    });

    test('progress, then done at once in the same state, ends the plan done: nothing left to do', async () => {
        const fill = scripted('fill', [{ done: 'inventory full: 25 ores' }]);
        const r = await sim(plan([phase(fill, {}, { name: 'mining' })]), { maxIdlePhases: 9 });
        expect(selected(r)).toEqual(['mining', 'mining']);
        expect(r.result).toMatchObject({
            status: 'done',
            reason: `${NOTHING}: mining done (try: inventory full: 25 ores)`,
        });
    });

    test('phases that undo each other without gaining XP are idle once their end states repeat', async () => {
        const r = await sim(
            plan([
                phase(move, { to: 'east' }, { name: 'east', when: v => v.last?.phase !== 'east' }),
                phase(move, { to: 'west' }, { name: 'west' }),
            ]),
        );
        // Each run moves the bot; from the third on, each ends where an earlier one did.
        expect(selected(r)).toEqual(['east', 'west', 'east', 'west', 'east']);
        expect(r.result).toMatchObject({
            status: 'done',
            reason: expect.stringContaining('nothing left to do: east, west'),
        });
    });

    test('a phase that only changes HP is idle', async () => {
        const r = await sim(plan([phase(rest, {})]));
        expect(r.runs.map(x => x.result.reason)).toEqual(['rest: rested', 'rest: rested']);
        expect(r.result).toMatchObject({ status: 'done', reason: expect.stringContaining('nothing left to do: rest') });
        expect(r.result.hp).toEqual({ current: 8, max: 10 });
    });

    test('a phase that makes progress resets the idle count', async () => {
        const r = await sim(
            plan(
                [phase(noop, {}, { when: v => v.last?.phase !== 'noop' }), phase(train, {})],
                v => v.runs('train') >= 4,
            ),
        );
        expect(r.result.status).toBe('done');
        expect(r.result.stepRuns).toEqual({ noop: 4, train: 4 });
    });

    test("every phase's params are checked before the first phase runs", async () => {
        const r = await sim(
            plan([
                phase(chop, {}),
                // A plan file type-checks this; a draft run before it is checked must still fail fast.
                phase(chop, { tree: 'maple' } as never, { name: 'second' }),
            ]),
        );
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toStartWith('phase "second" has invalid params: tree:');
        expect(r.runs).toEqual([]);
        expect(r.driver.commands).toEqual([]);
    });

    test('a phase with a param its task does not take fails the plan at load, naming the phase and the key', async () => {
        const r = await sim(plan([phase(chop, {}), phase(chop, { tre: 'oak' } as never, { name: 'second' })]));
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toBe('phase "second" has unknown param "tre" (chop takes: tree)');
        expect(r.runs).toEqual([]);
        expect(r.driver.commands).toEqual([]);
    });

    test('a throwing when ends the plan error, naming the phase and the predicate', async () => {
        const r = await sim(plan([phase(chop, {}, { when: v => v.level('Woodcuting') > 1 })]));
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toStartWith('phase "chop" when threw: unknown skill "Woodcuting"');
    });

    test("a phase's until that throws mid-phase stops the phase and ends the plan error", async () => {
        const r = await sim(
            plan([
                phase(
                    chop,
                    {},
                    {
                        until: v => {
                            if (v.inv('Logs') >= 2) throw new Error('boom');
                            return false;
                        },
                    },
                ),
            ]),
        );
        expect(r.runs).toHaveLength(1);
        expect(r.result).toMatchObject({ status: 'error', reason: 'phase "chop" until threw: boom' });
    });

    test("the plan's until that throws ends the plan error", async () => {
        const r = await sim(plan([phase(chop, {})], v => v.runs('chop ') > 0));
        expect(r.result).toMatchObject({
            status: 'error',
            reason: 'plan until threw: no phase "chop " in plan "test-plan"',
        });
    });

    test('an onFail that throws ends the plan error', async () => {
        const r = await sim(
            plan([
                phase(
                    scripted('broken', [{ fail: 'broke' }]),
                    {},
                    {
                        onFail: () => {
                            throw new Error('boom');
                        },
                    },
                ),
            ]),
        );
        expect(r.result).toMatchObject({ status: 'error', reason: 'phase "broken" onFail threw: boom' });
    });
});
