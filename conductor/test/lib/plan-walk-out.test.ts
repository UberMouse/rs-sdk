// The way out of a bank the plan runner learns (lib/plan/walk-out.ts): the next phase's first walk click becomes the
// bank phase's `walkOut`.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import type { BotAction } from '../../../sdk/types';
import { send, ticks } from '../../core/op';
import { definePlan, type Phase, phase, type PlanView } from '../../lib/plan';
import type { PlanRun } from '../../lib/plan/run';
import { PHASE_SETTLE_READS, settlePhase } from '../../lib/plan/settle';
import { RELEARN_AFTER, walkOuts } from '../../lib/plan/walk-out';
import { defineTask, type TaskResult } from '../../lib/task';
import bankTask from '../../tasks/bank';
import waitTask from '../../tasks/wait';
import { bankReact } from '../react';
import { type PlanSimulation, simulatePlan } from '../simulate';
import { LUMBRIDGE, world } from '../world';

const HERE = { x: LUMBRIDGE.x, z: LUMBRIDGE.z };
const east = (n: number) => ({ x: HERE.x + n, z: HERE.z });
const walk = (to: { x: number; z: number }): BotAction => ({ type: 'walkTo', ...to, running: true, reason: 'leg' });
const CLICK: BotAction = { type: 'interactLoc', x: HERE.x, z: HERE.z, locId: 1, optionIndex: 1, reason: 'work' };

const BOOTH = world().loc('Bank booth', HERE.x, HERE.z + 3, { options: ['Bank', 'Collect'] });

/** The phase after the bank: its n-th run sends `sends[n]` (the last repeating) and ends with logs to bank. */
function after(name: string, sends: BotAction[]) {
    let run = 0;
    return defineTask({
        name,
        description: 'plan test phase after a bank',
        params: z.object({ spot: z.number().optional() }),
        steps: [
            {
                name: 'go',
                when: () => true,
                *run() {
                    yield* send(sends[Math.min(run++, sends.length - 1)]!);
                    yield* ticks(1);
                    return { done: 'went' };
                },
            },
        ],
    });
}

/** bank, next, bank, next... for `trips` bank runs; `next(i)` names the phase after the i-th bank run. */
async function trips(
    phases: Phase[],
    count: number,
    bankParams: object = {},
    next: (bankRuns: number) => string = () => phases[0]!.name,
) {
    const bank = phase(
        bankTask,
        { deposit: [{ item: 'Logs' }], ...bankParams },
        { name: 'bank', when: v => v.inv('Logs') > 0 },
    );
    const plan = definePlan({
        name: 'test-plan',
        phases: [
            bank,
            ...phases.map(p => ({
                ...p,
                when: (v: Parameters<NonNullable<Phase['when']>>[0]) => next(v.runs('bank') - 1) === p.name,
            })),
        ],
        until: v => v.runs('bank') >= count,
    });
    const deposits = bankReact([]);
    return simulatePlan(plan, {
        // Nothing here gains XP, which the no-progress rails would end the plan on.
        maxNoProgressDones: 100,
        maxIdlePhases: 100,
        timeline: [BOOTH.inv('Logs').build()],
        // Every phase after the bank leaves a log to bank; walks leave the bot where it is.
        react: (action, state) =>
            action.reason === 'leg' || action.reason === 'work'
                ? s => world(s).inv('Logs').build()
                : action.type === 'walkTo'
                  ? undefined
                  : deposits(action, state),
    });
}

/** The `walkOut` each bank run was given. */
const given = (r: PlanSimulation) =>
    r.runs
        .filter(x => x.phase === 'bank')
        .map(x => (x.events.find(e => e.type === 'start')!.params as { walkOut?: unknown }).walkOut ?? null);

describe('the runner learns the way out of a bank', () => {
    test('the next phase’s first walk click goes behind the last bank click from the next trip on', async () => {
        const r = await trips([phase(after('field', [walk(east(10))]), {})], 3);
        expect(r.result.status).toBe('done');
        expect(given(r)).toEqual([null, east(10), east(10)]);
    });

    test('the tile is not moved on by the clicks of a trip that walked out', async () => {
        const r = await trips([phase(after('field', [walk(east(10)), walk(east(20)), walk(east(30))]), {})], 4);
        expect(given(r)).toEqual([null, east(10), east(10), east(10)]);
    });

    test('a phase that clicks first teaches nothing', async () => {
        const r = await trips([phase(after('stand', [CLICK]), {})], 3);
        expect(given(r)).toEqual([null, null, null]);
    });

    test('a next phase that stops walking costs one wrong step', async () => {
        const r = await trips([phase(after('field', [walk(east(10)), CLICK]), {})], 4);
        expect(given(r)).toEqual([null, east(10), null, null]);
    });

    test('a way that bends back toward the bank keeps the tile', async () => {
        const r = await trips([phase(after('field', [walk(east(10)), walk(east(-20))]), {})], 4);
        expect(given(r)).toEqual([null, east(10), east(10), east(10)]);
    });

    test('the same phase with other params costs one wrong step, then the new way is learned', async () => {
        const field = phase(after('field', [walk(east(10)), walk(east(-10))]), {});
        const r = await trips([{ ...field, params: (v: PlanView) => ({ spot: v.runs('bank') < 2 ? 1 : 2 }) }], 5);
        expect(given(r)).toEqual([null, east(10), null, null, east(-10)]);
    });

    test('after RELEARN_AFTER walk-outs one trip goes without and learns afresh', async () => {
        const sends = [...Array<BotAction>(RELEARN_AFTER + 1).fill(walk(east(10))), walk(east(20))];
        const r = await trips([phase(after('field', sends), {})], RELEARN_AFTER + 3);
        const out = Array<typeof HERE>(RELEARN_AFTER).fill(east(10));
        expect(given(r)).toEqual([null, ...out, null, east(20)]);
    });

    test('a click on what lies at the end of the way keeps the tile', async () => {
        const door: BotAction = { ...CLICK, x: HERE.x + 11 };
        const r = await trips([phase(after('field', [walk(east(10)), door]), {})], 4);
        expect(given(r)).toEqual([null, east(10), east(10), east(10)]);
    });

    test('a different next phase costs one wrong step, then is learned once it has followed twice', async () => {
        const r = await trips(
            [phase(after('field', [walk(east(10))]), {}), phase(after('mill', [walk(east(20))]), {})],
            6,
            {},
            i => (i < 1 ? 'field' : 'mill'),
        );
        expect(given(r)).toEqual([null, east(10), null, null, east(20), east(20)]);
    });

    test('phases taking turns get one wrong step in all', async () => {
        const r = await trips(
            [phase(after('field', [walk(east(10))]), {}), phase(after('mill', [walk(east(20))]), {})],
            6,
            {},
            i => (i % 2 ? 'mill' : 'field'),
        );
        expect(given(r)).toEqual([null, east(10), null, null, null, null]);
    });

    test('a plan’s own walkOut is never replaced', async () => {
        const r = await trips([phase(after('field', [walk(east(10))]), {})], 3, { walkOut: east(5) });
        expect(given(r)).toEqual([east(5), east(5), east(5)]);
    });
});

const walkOutOf = (params: unknown) => (params as { walkOut?: unknown }).walkOut;

describe('what a learned way out is given to', () => {
    const AREA = { ...HERE, radius: 6 };
    const BANK = phase(bankTask, { deposit: [{ item: 'Logs' }] }, { name: 'bank' });
    const NEXT = phase(waitTask, { ticks: 1 }, { name: 'field' });
    const done = { status: 'done' } as TaskResult;
    const s = world().build();

    /** A memory that has seen the walk click `to`, from the floor of `from`, follow a bank run. */
    function taught(to: { x: number; z: number }, from = s) {
        const memory = walkOuts();
        memory.begin(BANK, {}, s);
        memory.ran(BANK, done);
        memory.begin(NEXT, {}, from);
        memory.sent({ type: 'say', message: 'hi', reason: 'chat' }, from.player);
        memory.sent(walk(to), from.player);
        memory.ran(NEXT, done);
        return memory;
    }

    test('within 40 tiles of the area, else of the bot', () => {
        expect(walkOutOf(taught(east(40)).begin(BANK, { area: AREA }, s))).toEqual(east(40));
        expect(walkOutOf(taught(east(41)).begin(BANK, { area: AREA }, s))).toBeUndefined();
        expect(walkOutOf(taught(east(40)).begin(BANK, {}, s))).toEqual(east(40));
        expect(walkOutOf(taught(east(41)).begin(BANK, {}, s))).toBeUndefined();
    });

    test('the same floor only', () => {
        expect(walkOutOf(taught(east(10)).begin(BANK, { area: { ...AREA, level: 1 } }, s))).toBeUndefined();
        const upstairs = world()
            .player({ at: { ...HERE, level: 1 } })
            .build();
        expect(walkOutOf(taught(east(10), upstairs).begin(BANK, { area: AREA }, s))).toBeUndefined();
        expect(walkOutOf(taught(east(10), upstairs).begin(BANK, { area: { ...AREA, level: 1 } }, s))).toEqual(east(10));
    });

    test('never into the Wilderness', () => {
        const at = { x: 3100, z: 3515 };
        const near = world().player({ at }).build();
        expect(walkOutOf(taught({ x: 3100, z: 3530 }, near).begin(BANK, {}, near))).toBeUndefined();
    });

    test('a bank run that did not end done is followed by nothing', () => {
        const memory = walkOuts();
        memory.begin(BANK, {}, s);
        memory.ran(BANK, { status: 'failed' } as TaskResult);
        memory.begin(NEXT, {}, s);
        memory.sent(walk(east(10)), s.player);
        memory.ran(NEXT, done);
        expect(walkOutOf(memory.begin(BANK, {}, s))).toBeUndefined();
    });

    test('a look between the bank and the next phase is passed over', () => {
        const memory = walkOuts();
        memory.begin(BANK, {}, s);
        memory.ran(BANK, done);
        const look: Phase = { ...NEXT, name: 'look', task: { ...NEXT.task, observes: true } };
        memory.begin(look, {}, s);
        memory.ran(look, done);
        memory.begin(NEXT, {}, s);
        memory.sent(walk(east(10)), s.player);
        memory.ran(NEXT, done);
        expect(walkOutOf(memory.begin(BANK, {}, s))).toEqual(east(10));
    });
});

describe('whether a run left the bot walking', () => {
    const BANK = phase(bankTask, { deposit: [{ item: 'Logs' }] }, { name: 'bank' });
    const s = world().build();

    /** A bank run given its own `walkOut`, which sent `sends` and ended `status`. */
    function ran(sends: BotAction[], status: TaskResult['status'] = 'done') {
        const memory = walkOuts();
        memory.begin(BANK, { walkOut: east(10) }, s);
        for (const action of sends) memory.sent(action, s.player);
        return memory.ran(BANK, { status } as TaskResult);
    }

    test('a done bank run whose walk-out click went out', () => {
        expect(ran([CLICK, walk(east(10))])).toBe(true);
    });

    test('not one that never sent it, or only walked elsewhere', () => {
        expect(ran([])).toBe(false);
        expect(ran([CLICK, walk(east(5))])).toBe(false);
    });

    test('not one that failed', () => {
        expect(ran([walk(east(10))], 'failed')).toBe(false);
    });
});

/** Reads taken after a run that returned here, the bot a tile further east at each. */
async function reads(walking: boolean) {
    let taken = 0;
    const run = {
        def: {},
        opts: {
            nextTick: async () =>
                world()
                    .player({ at: east(++taken) })
                    .build(),
        },
        emit: () => {},
        safe: { observe: () => {} },
        bankSeen: { observe: () => {}, counts: () => null },
        shelves: { observe: () => {} },
        thefts: { observe: () => {} },
        journalSeen: { observe: () => {} },
        slayerSeen: { observe: () => {} },
        pace: { observe: () => {} },
        gains: { observe: () => {} },
        lastPlanTick: null,
    } as unknown as PlanRun;
    const bank = phase(bankTask, {}, { name: 'bank' });
    await settlePhase(run, bank, world().player({ at: HERE }).build(), { walking, ownEnd: true });
    return taken;
}

describe('settling after a run that walked out', () => {
    test('one read, the changing position left out', async () => {
        expect(await reads(true)).toBe(1);
    });

    test('else it waits for the bot to stand', async () => {
        expect(await reads(false)).toBe(PHASE_SETTLE_READS);
    });
});
