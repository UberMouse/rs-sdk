// The state reads between a phase run and the next choice (lib/plan/settle.ts).
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../../sdk/types';
import { TimelineDriver } from '../../../core/drivers/timeline';
import { definePlan, phase, type PhaseOptions, type PlanDef, type Predicate } from '../../../lib/plan';
import { runPlan } from '../../../lib/plan/runner';
import { PHASE_SETTLE_READS, PLAN_SETTLE_TICKS } from '../../../lib/plan/settle';
import type { StopCondition } from '../../../lib/stop';
import { TICK_MS } from '../../../lib/util';
import { world } from '../../world';
import { BASE, train, watch, scripted, failing, plan, sim, LX, LZ } from './tasks';

/**
 * Runs `def` from BASE with phase runs that see the world as the plan last read it and change nothing, and a plan
 * `nextTick` that hands out `ticks` in turn (throwing an Error one), then the last state again a tick on. `reads`
 * counts the plan's nextTick calls.
 */
async function settling(
    def: PlanDef,
    ticks: (BotWorldState | Error)[],
    opts: { nextTick?: boolean; stops?: StopCondition[]; tickEnd?: true } = {},
) {
    let cur: BotWorldState = { ...BASE.build(), ...(opts.tickEnd && { tickEnd: true }) };
    const queue = [...ticks];
    const events: Record<string, unknown>[] = [];
    let reads = 0;
    const sinks = {
        event: (e: Record<string, unknown>) => events.push(e),
        print: () => {},
        screenshot: async () => null,
    };
    const nextTick = async () => {
        reads++;
        const next = queue.shift() ?? { ...cur, tick: cur.tick + 1 };
        if (next instanceof Error) throw next;
        return (cur = next);
    };
    const result = await runPlan(def, {
        botName: 'tester',
        runId: 'plan-1',
        logFile: '/logs/plan-1.ndjson',
        sinks,
        stops: opts.stops ?? [],
        state: () => cur,
        ...(opts.nextTick !== false && { nextTick }),
        newPhaseRun: (p, index) => ({
            driver: new TimelineDriver([cur]),
            sinks: { ...sinks, event: () => {} },
            runId: `phase-${index}-${p.name}`,
            logFile: `/logs/phase-${index}.ndjson`,
        }),
    });
    return { result, events, reads, selected: events.filter(e => e.type === 'select').map(e => e.phase) };
}

/** BASE with the player `dx` tiles east of its start, `tick` ticks on. */
const eastBy = (dx: number, tick = dx) => ({
    ...world(BASE.build())
        .player({ at: { x: LX + dx, z: LZ } })
        .build(),
    tick,
});

const settles = (r: { events: Record<string, unknown>[] }) => r.events.filter(e => e.type === 'settle');

/** A phase done at once that changes nothing, chosen while the bot stands where it started. */
const goPhase = (opts: PhaseOptions = {}) =>
    phase(scripted('go', [{ done: 'went' }]), {}, { when: v => v.x === LX, ...opts });

/** A one-phase plan whose phase is done at once and changes nothing. */
const stay = (until: Predicate) =>
    definePlan({ name: 'test-plan', phases: [phase(scripted('stay', [{ done: 'stayed' }]), {})], until });

/** The plan's settle reads after one run of a task called `name`, before the end-of-plan settle. */
const settleReads = async (name: string, o: { tickEnd?: true; phase?: PhaseOptions; end?: object } = {}) => {
    const run = phase(scripted(name, [(o.end ?? { done: 'x' }) as { done: string }]), {}, o.phase ?? {});
    const def = definePlan({ name: 'test-plan', phases: [run], until: v => v.runs(run.name) >= 1 });
    const r = await settling(def, [], { ...(o.tickEnd && { tickEnd: true }) });
    return r.reads - (r.result.status === 'done' ? PLAN_SETTLE_TICKS : 0);
};

describe('the settle after a phase run', () => {
    test('the next selection sees the state published after the run: a phase gated on it is chosen', async () => {
        const there = phase(scripted('there', [{ done: 'arrived' }]), {}, { when: v => v.x === LX + 1 });
        const r = await settling(
            definePlan({ name: 'test-plan', phases: [goPhase(), there], until: v => v.runs('there') >= 1 }),
            [eastBy(1), eastBy(1, 2)],
        );
        expect(r.selected).toEqual(['go', 'there']);
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        // Only go's settle read more than one state; there's read one, unchanged.
        expect(settles(r)).toEqual([{ type: 'settle', phase: 'go', reads: 2, changed: true }]);
    });

    test('a state that keeps changing ends the settle at PHASE_SETTLE_READS reads', async () => {
        const xs: number[] = [];
        const probe = phase(scripted('probe', [{ done: 'x' }]), {}, { when: v => (xs.push(v.x), false) });
        const once = phase(scripted('go', [{ done: 'went' }]), {}, { when: v => v.runs('go') < 1 });
        const r = await settling(
            definePlan({ name: 'test-plan', phases: [once, probe] }),
            [1, 2, 3, 4, 5, 6, 7].map(dx => eastBy(dx)),
        );
        expect(r.reads).toBe(PHASE_SETTLE_READS);
        expect(xs).toEqual([LX + PHASE_SETTLE_READS]);
        expect(settles(r)).toEqual([{ type: 'settle', phase: 'go', reads: PHASE_SETTLE_READS, changed: true }]);
        expect(r.result.reason).toStartWith('no phase applies');
    });

    test('a run whose settled state differs from its start is not idle; one whose settled state equals it is', async () => {
        // Each run ends where it started, and only the settle sees it moved.
        const moved = await settling(
            stay(v => v.runs('stay') >= 3),
            [1, 1, 2, 2, 3, 3].map((dx, i) => eastBy(dx, i + 1)),
        );
        expect(moved.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        // Back where it started once the settle ends: idle, so the instant repeat ends the plan.
        const back = await settling(
            stay(() => false),
            [eastBy(1), { ...BASE.build(), tick: 2 }, { ...BASE.build(), tick: 3 }],
        );
        expect(back.selected).toEqual(['stay', 'stay']);
        expect(back.result.reason).toStartWith('nothing left to do: stay done');
        expect(settles(back)).toEqual([{ type: 'settle', phase: 'stay', reads: 3, changed: false }]);
    });

    test('settle false on the plan or the phase skips it, and without nextTick there is none', async () => {
        const plans = [
            definePlan({ name: 'test-plan', phases: [goPhase()], settle: false }),
            definePlan({ name: 'test-plan', phases: [goPhase({ settle: false })] }),
        ];
        for (const def of plans) {
            const r = await settling(def, [eastBy(1)]);
            // Unsettled, the second selection still sees the start, and go repeats in place: only the end-of-plan settle reads.
            expect(r.selected).toEqual(['go', 'go']);
            expect(r.reads).toBe(PLAN_SETTLE_TICKS);
            expect(settles(r)).toEqual([]);
        }
        const none = await settling(definePlan({ name: 'test-plan', phases: [goPhase()] }), [eastBy(1)], {
            nextTick: false,
        });
        expect(none.selected).toEqual(['go', 'go']);
        expect(none.result.reason).toStartWith('nothing left to do');
        // A phase's own settle wins over the plan's.
        const there = phase(scripted('there', [{ done: 'arrived' }]), {}, { when: v => v.x === LX + 1 });
        const own = await settling(
            definePlan({
                name: 'test-plan',
                phases: [goPhase({ settle: true }), there],
                settle: false,
                until: v => v.runs('there') >= 1,
            }),
            [eastBy(1)],
        );
        expect(own.selected).toEqual(['go', 'there']);
    });

    test('under tick-end publishing only a run that ends by itself in a task known to end settled skips it', async () => {
        expect(await settleReads('bank', { tickEnd: true })).toBe(0);
        expect(await settleReads('bank')).toBe(1);
        for (const name of ['interact', 'talk', 'travel', 'wait', 'combat', 'woodcutting', 'mining'])
            expect(await settleReads(name, { tickEnd: true }), name).toBe(1);
        expect(await settleReads('bank', { tickEnd: true, phase: { settle: true } })).toBe(1);
        expect(await settleReads('bank', { tickEnd: true, phase: { onFail: 'continue' }, end: { fail: 'x' } })).toBe(1);
        // Cut short by its own `until` (met from the second look on): whatever it was doing has not landed.
        let looks = 0;
        expect(await settleReads('bank', { tickEnd: true, phase: { until: () => looks++ > 0 }, end: {} })).toBe(1);
        expect(looks).toBeGreaterThan(1);
    });

    test('a nextTick that throws ends the settle with the last state read, and the plan goes on', async () => {
        const there = phase(scripted('there', [{ done: 'arrived' }]), {}, { when: v => v.x === LX + 1 });
        const def = definePlan({ name: 'test-plan', phases: [goPhase(), there], until: v => v.runs('there') >= 1 });
        const r = await settling(def, [eastBy(1), new Error('client stopped publishing')]);
        expect(r.selected).toEqual(['go', 'there']);
        expect(r.result.status).toBe('done');
        expect(settles(r)[0]).toEqual({ type: 'settle', phase: 'go', reads: 1, changed: true });
        // Thrown at the first read: the run's own end state stands, and nothing changed to log.
        const stalled = await settling(
            definePlan({ name: 'test-plan', phases: [goPhase()], until: v => v.runs('go') >= 1 }),
            [new Error('client stopped publishing')],
        );
        expect(stalled.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(settles(stalled)).toEqual([]);
    });

    test('a minutes stop that comes true on a settle read ends the plan done before another phase starts', async () => {
        const r = await settling(
            stay(() => false),
            [{ ...BASE.build(), tick: 60_000 / TICK_MS }],
            { stops: [{ kind: 'minutes', minutes: 1 }] },
        );
        expect(r.result).toMatchObject({ status: 'done', reason: 'reached 1 min' });
        expect(r.events.filter(e => e.type === 'phase-start')).toHaveLength(1);
        expect(r.result.recent.map(x => x.reason)).toEqual(['try: stayed']);
    });

    test('a respawn a settle read shows ends the plan failed: died between phases', async () => {
        const base = BASE.build();
        const r = await settling(
            stay(() => false),
            [{ ...base, tick: 1, player: { ...base.player!, respawnCount: 1 } }],
        );
        expect(r.result).toMatchObject({
            status: 'failed',
            reason: 'died between phases (1 respawn since the plan started); last: stay done: try: stayed',
        });
        expect(r.events.filter(e => e.type === 'phase-start')).toHaveLength(1);
    });
});

/** Quest done at tick `doneAt`, the Smithing lump (and its level) `lumpAt`, as a quest reward reaches the client. */
const reward = (doneAt: number, lumpAt: number) =>
    BASE.skill('Smithing', 1, 0).series(40, (w, i) => {
        const withQuest = i >= doneAt ? w.quests({ imp: 'done' }) : w;
        return i >= lumpAt ? withQuest.skill('Smithing', 40, 12725) : withQuest;
    });

const questPlan = (until: Predicate) => plan([phase(watch, {})], until);

describe('reward lumps outside a phase', () => {
    test('a lump a few ticks after the plan until holds is in the result, not in the phase', async () => {
        const r = await sim(
            questPlan(v => v.questDone('imp')),
            { timeline: reward(3, 5) },
        );
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(r.result.xpGained).toEqual({ Smithing: 12725 });
        expect(r.result.levelsGained).toEqual({ Smithing: { from: 1, to: 40 } });
        expect(r.runs[0]!.result.xpGained).toEqual({});
        expect(r.result.phases.map(p => p.xpGained)).toEqual([{}]);
    });

    test('a lump one tick after the quest flip is counted', async () => {
        const r = await sim(
            questPlan(v => v.questDone('imp')),
            { timeline: reward(3, 4) },
        );
        expect(r.result.xpGained).toEqual({ Smithing: 12725 });
    });

    test('a lump past the settle is not waited for', async () => {
        const r = await sim(
            questPlan(v => v.questDone('imp')),
            { timeline: reward(3, 3 + PLAN_SETTLE_TICKS + 10) },
        );
        expect(r.result.xpGained).toEqual({});
    });

    test('a lump in a later phase window counts once, in the total and that phase', async () => {
        // train gains Woodcutting in its own window; the Smithing lump lands in the next phase window (the sim has no gap between phases).
        const r = await sim(
            plan([phase(train, {}, { when: v => v.runs('train') < 1 }), phase(watch, {})], v => v.questDone('imp')),
            { timeline: reward(8, 4) },
        );
        expect(r.result.status).toBe('done');
        expect(r.result.xpGained.Smithing).toBe(12725);
        expect(r.result.xpGained.Woodcutting).toBe(10);
        const phased = r.result.phases.reduce((n, p) => n + (p.xpGained.Smithing ?? 0), 0);
        expect(r.result.phases.map(p => p.xpGained.Smithing ?? 0)).toEqual([0, 12725]);
        expect(phased).toBe(12725);
    });

    test('a plan that fails does not wait for late XP', async () => {
        const r = await sim(plan([phase(failing('f'), {})]), { timeline: reward(1, 2) });
        expect(r.result.status).toBe('failed');
        expect(r.result.xpGained).toEqual({});
    });
});
