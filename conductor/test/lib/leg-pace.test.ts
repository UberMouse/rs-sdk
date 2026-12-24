import { describe, expect, test } from 'bun:test';
import {
    BETWEEN_TASKS_TICKS,
    curveTicks,
    LOST_TICKS,
    type LegPace,
    lostOver,
    marksOf,
    PACE_SLACK,
    type PaceInput,
    paceFindings,
    type PaceReference,
    taskExpectation,
    UNMEASURED_TICKS,
    withoutExpectation,
} from '../../lib/leg-pace';
import type { LogEvent } from '../../lib/run-watchdog';
import { KIND_YIELD, REFERENCE_XP_PER_TICK, TURAEL_TASK } from '../../lib/slayer/yield';
import { xpForLevel } from '../../lib/xp';

/** `fish` makes 10 Fishing XP a tick over 10,000 ticks in its run; `quest` is only a time; bats are 5 a tick. */
const REF: PaceReference = {
    legs: {
        fish: [
            {
                ticks: 10_000,
                run: 'r1',
                skills: ['Fishing'],
                curve: [
                    [0, 0],
                    [100_000, 10_000],
                ],
            },
        ],
        quest: [
            { ticks: 400, run: 'r1' },
            { ticks: 500, run: 'r2' },
        ],
    },
    kinds: { bats: { xp: 100, ticks: 20, overhead: 100, tasks: 3, runs: ['r1'] } },
};

/** A plan log: phase runs of `ticks` each with what they gained, and Slayer events, as they come. */
type Step =
    | [phase: string, ticks: number, xp?: Record<string, number>]
    | { slayer: string | null; left?: number; event?: string };
const PHASES = [
    { phase: 'work', task: 'combat' },
    { phase: 'walk', task: 'travel' },
];
function log(...steps: Step[]): LogEvent[] {
    const out: LogEvent[] = [{ t: 0, type: 'start', plan: 'p', phases: PHASES }];
    let tick = 0;
    for (const s of steps) {
        if (Array.isArray(s)) {
            out.push({ t: tick, type: 'phase-start', phase: s[0], tick });
            tick += s[1];
            out.push({ t: tick, type: 'phase-end', phase: s[0], tick, xpGained: s[2] ?? {} });
        } else {
            const task = s.slayer === null ? null : { key: s.slayer, left: s.left ?? 10 };
            out.push({ t: tick, type: 'slayer', event: s.event ?? (task ? 'assigned' : 'completed'), task, tick });
        }
    }
    return out;
}
const find = (events: LogEvent[], pace: PaceInput, phaseEvents: LogEvent[] = []) =>
    paceFindings({ plan: 'p', events, phaseEvents, pace: { reference: REF, startXp: {}, ...pace } });

const fishing = (perTick: number) =>
    log(...Array.from({ length: 50 }, (): Step => ['work', 1000, { Fishing: 1000 * perTick }]));
const idle = (n: number): Step[] => Array.from({ length: n }, () => ['work', 400] as Step);
const keyOf = (...s: Step[]) => find(log(...s), { leg: 'fish' })[0]?.key;
const fishRun = (name: string, ticks: number): LegPace => ({
    ticks,
    run: name,
    skills: ['Fishing'],
    curve: [
        [0, 0],
        [100_000, ticks],
    ],
});
const sourceOf = (...runs: LegPace[]) =>
    find(log(['work', 9000, { Fishing: 1000 }]), {
        leg: 'fish',
        reference: { ...REF, legs: { fish: runs } },
    })[0]!.detail.source;
const report = (tick: number, gained: string): LogEvent => ({ t: 1 + tick, type: 'progress', tick, gained });
const hounds = (n: number) => find(log({ slayer: 'hellhounds', left: 80 }, ['work', n]), { leg: 'slayer' });
const untasked = (n: number) => find(log({ slayer: null }, ['walk', n]), { leg: 'slayer' });
const seenBy = (n: number, players: { name: string }[]): LogEvent => ({
    t: 1 + n,
    type: 'progress',
    tick: 1000 + n,
    gained: '',
    players,
});

describe('a route leg against its reference run', () => {
    test('fires once LOST_TICKS are lost beyond the slack, and not a tick before', () => {
        // nothing gained: every tick is lost
        expect(find(log(['work', LOST_TICKS - 1]), { leg: 'fish' })).toEqual([]);
        const [f] = find(log(['work', LOST_TICKS]), { leg: 'fish' });
        expect(f).toMatchObject({ signal: 'lowrate', plan: 'p', detail: { rate: 0, lost: LOST_TICKS } });
        expect(f!.evidence).toContain(
            'fish: 0.0 Fishing XP a tick over 600 ticks, trips included, where 10.0 is expected',
        );
    });
    test('a leg within the slack never fires, however long it takes; one beyond it does', () => {
        expect(find(fishing(10 / PACE_SLACK + 0.01), { leg: 'fish' })).toEqual([]);
        expect(find(fishing(10 / PACE_SLACK - 0.2), { leg: 'fish' })).toHaveLength(1);
    });
    test('walks and banking count, and the line says how much of the time they were', () => {
        const [f] = find(log(['work', 300, { Fishing: 1000 }], ['walk', 700]), { leg: 'fish' });
        expect(f!.evidence).toContain('70% of the time went on walking and banking');
    });
    test('time made up early is no credit for a stretch that is slow later', () => {
        const fast: Step = ['work', 1000, { Fishing: 50_000 }];
        expect(find(log(fast, ['work', LOST_TICKS]), { leg: 'fish' })).toHaveLength(1);
        expect(find(log(fast, ['work', LOST_TICKS - 1]), { leg: 'fish' })).toEqual([]);
    });
    test('one slow stretch has one key however long it goes on; the next one has its own', () => {
        expect(keyOf(...idle(2))).toBe(keyOf(...idle(9))!);
        expect(keyOf(...idle(2), ['work', 1000, { Fishing: 90_000 }], ...idle(2))).not.toBe(keyOf(...idle(2)));
    });
    test('the ticks a leg goes without XP as a matter of course are allowed for', () => {
        const lumpy = { ...REF, legs: { fish: [{ ...REF.legs.fish![0]!, lump: 500 }] } };
        const from = LOST_TICKS + PACE_SLACK * 500;
        expect(find(log(['work', from - 1]), { leg: 'fish', reference: lumpy })).toEqual([]);
        expect(find(log(['work', from]), { leg: 'fish', reference: lumpy })).toHaveLength(1);
    });
    test('of three reference runs the middle one counts, of two the slower', () => {
        const [fast, mid, slow] = [fishRun('fast', 10_000), fishRun('mid', 20_000), fishRun('slow', 40_000)];
        expect(sourceOf(slow, fast, mid)).toBe('fish in mid');
        expect(sourceOf(fast, slow)).toBe('fish in slow');
    });
    test('the running phase counts by its progress reports', () => {
        const events = [...log(), { t: 1, type: 'phase-start', phase: 'work', tick: 0 }];
        expect(find(events, { leg: 'fish' }, [report(LOST_TICKS + 400, 'Fishing +4000')])).toEqual([]);
        expect(find(events, { leg: 'fish' }, [report(LOST_TICKS + 400, 'Fishing +100')])).toHaveLength(1);
    });
    test('a new login counts ticks from 0 and loses nothing', () => {
        const events = log(['work', 500, { Fishing: 5000 }]);
        events.push(
            { t: 900, type: 'phase-start', phase: 'work', tick: 10 },
            { t: 901, type: 'phase-end', phase: 'work', tick: 110, xpGained: { Fishing: 1000 } },
        );
        expect(marksOf(events).marks.at(-1)).toMatchObject({ tick: 610, xp: { Fishing: 6000 } });
    });
});

describe('a quest or an errand', () => {
    test('is held to the slowest run of it, all its tries together', () => {
        const most = Math.ceil(PACE_SLACK * 500 + LOST_TICKS);
        expect(find(log(['work', most - 1]), { leg: 'quest' })).toEqual([]);
        expect(find(log(['work', most]), { leg: 'quest' })[0]!.evidence).toBe(
            `quest has taken ${most} ticks, where the whole leg in r2 took 500`,
        );
        const before = marksOf(log(['work', most - 100])).marks;
        expect(find(log(['work', 99]), { leg: 'quest', before })).toEqual([]);
        expect(find(log(['work', 100]), { leg: 'quest', before })[0]!.evidence).toContain('over all its tries');
    });
});

describe('work with no figure', () => {
    test('is said at UNMEASURED_TICKS, for a leg and for a Slayer kind', () => {
        expect(find(log(['work', UNMEASURED_TICKS - 1]), { leg: 'new' })).toEqual([]);
        expect(find(log(['work', UNMEASURED_TICKS]), { leg: 'new' })).toMatchObject([
            { signal: 'unmeasured', key: 'unmeasured:new' },
        ]);
        const rats = (n: number) => find(log({ slayer: 'rats' }, ['work', n]), { leg: 'slayer' });
        expect(rats(UNMEASURED_TICKS - 1)).toEqual([]);
        expect(rats(UNMEASURED_TICKS)).toMatchObject([{ signal: 'unmeasured', key: 'unmeasured:the task of 10 rats' }]);
    });
    test('a plan that is no leg is not judged without a measured method, and is with one', () => {
        expect(find(log(['work', 5000]), {})).toEqual([]);
        const rate = { method: 'm', skill: 'Fishing', xpPerHour: 90_000 };
        const by = (events: LogEvent[]) =>
            paceFindings({ plan: 'p', events, phaseEvents: [], pace: { reference: REF }, methodRate: rate });
        expect(by(log(['work', 5000]))).toMatchObject([
            { signal: 'lowrate', detail: { expected: expect.closeTo(10, 1) } },
        ]);
        expect(by(log(['work', 5000, { Fishing: 50_000 }]))).toEqual([]);
    });
    test('the list names the legs and kinds with neither a row, a recorded run nor a measured method', () => {
        const legs = ['fish', 'new', 'by-method'].map(name => ({ name, measuredMethod: name === 'by-method' }));
        expect(withoutExpectation(legs, ['bats', 'rats', 'hellhounds'], REF)).toEqual({
            legs: ['new'],
            kinds: ['rats'],
        });
    });
});

describe('a Slayer task', () => {
    const row = KIND_YIELD.hellhounds!;
    test("is held to the kind's row, its way there allowed for", () => {
        const from = Math.ceil(LOST_TICKS + PACE_SLACK * row.overhead);
        expect(hounds(from - 1)).toEqual([]);
        expect(hounds(from)[0]!.evidence).toContain(`the task of 80 hellhounds: 0.0 Slayer XP a tick`);
        const { expect: e, measured } = taskExpectation('hellhounds', 80, false, REF);
        expect(measured).toBe(true);
        expect(e.ticks(0, row.xp)).toBeCloseTo(row.ticks);
    });
    test("a kind the plan swaps is held to the plan's average, one of Turael's own to its own row", () => {
        const swapped = taskExpectation('aberrant specters', 80, false, REF).expect;
        expect(1 / swapped.ticks(0, 1)).toBeCloseTo(REFERENCE_XP_PER_TICK.bones);
        const own = taskExpectation('monkeys', 80, false, REF).expect;
        expect(1 / own.ticks(0, 1)).toBeCloseTo(KIND_YIELD.monkeys!.xp / KIND_YIELD.monkeys!.ticks);
    });
    test('a kind without a row is held to its recorded tasks', () => {
        expect(taskExpectation('bats', 20, false, REF)).toMatchObject({ measured: true, expect: { overhead: 100 } });
        expect(taskExpectation('rats', 20, false, REF).measured).toBe(false);
    });
    test('each task starts anew, and the last kill of one is not credit for the next', () => {
        const slow: Step = ['work', 1500, { Slayer: 1000 }];
        const events = log({ slayer: 'bats' }, slow, { slayer: null }, ['walk', 100], { slayer: 'bats' }, [
            'work',
            100,
        ]);
        expect(find(events, { leg: 'slayer' })).toEqual([]);
        // ended within a phase run: its XP comes with the end of the run
        const inside = log({ slayer: 'bats' });
        inside.push(
            { t: 1, type: 'phase-start', phase: 'work', tick: 0 },
            { t: 2, type: 'slayer', event: 'completed', task: null, tick: 90 },
            { t: 3, type: 'phase-end', phase: 'work', tick: 100, xpGained: { Slayer: 1000 } },
        );
        const { marks, tasks } = marksOf(inside);
        expect(marks[tasks.at(-1)!.from]!.xp).toEqual({ Slayer: 1000 });
    });
    test('the gem naming the task there is begins none', () => {
        const events = log({ slayer: 'bats' }, ['work', 800], { slayer: 'bats', event: 'gem' }, ['work', 100]);
        expect(marksOf(events).tasks).toHaveLength(1);
        expect(find(events, { leg: 'slayer' })).toHaveLength(1);
    });
    test('a task goes on over a new process, by the kind and no more kills than were left', () => {
        const first = marksOf(log({ slayer: 'bats', left: 80 }, ['work', 700, { Slayer: 500 }]));
        const pace = { leg: 'slayer', startXp: { Slayer: 500 }, before: first.marks, open: first.tasks[0]! };
        const next = (left: number, kind = 'bats') =>
            find(log({ slayer: kind, left, event: 'gem' }, ['work', 200]), pace);
        expect(next(70)[0]!.detail).toMatchObject({ piece: 'the task of 80 bats', ticks: 900 });
        expect(next(90)).toEqual([]);
        expect(next(70, 'monkeys')).toEqual([]);
    });
    test('the time between two tasks is held to the way to the master', () => {
        const from = Math.ceil(LOST_TICKS + PACE_SLACK * BETWEEN_TASKS_TICKS);
        expect(untasked(from - 1)).toEqual([]);
        expect(untasked(from)[0]!.evidence).toContain(`no Slayer task for ${from} ticks`);
    });
    test("a kind of Turael's without a figure is held to the average of his tasks", () => {
        expect(taskExpectation('rats', 80, false, REF).expect.ticks(0, TURAEL_TASK.xp)).toBeCloseTo(TURAEL_TASK.ticks);
    });
    test('with Prayer at 99 the average is the one without its bones', () => {
        const events = log({ slayer: 'infernal mages', left: 80 }, ['work', 5000]);
        const expected = (Prayer: number) =>
            find(events, { leg: 'slayer', startXp: { Prayer } }).find(f => f.signal === 'lowrate')!.detail.expected;
        expect(expected(0)).toBeCloseTo(REFERENCE_XP_PER_TICK.bones);
        expect(expected(xpForLevel(99))).toBeCloseTo(REFERENCE_XP_PER_TICK.prayerDone);
    });
    test('players near for half of the reports or more are named', () => {
        const events = [...log({ slayer: 'bats' }), { t: 1, type: 'phase-start', phase: 'work', tick: 0 }];
        const ann = [{ name: 'Ann' }];
        const line = (...near: { name: string }[][]) =>
            find(
                events,
                { leg: 'slayer' },
                near.map((p, i) => seenBy(i, p)),
            )[0]!.evidence;
        expect(line(ann, [])).toContain('near it: Ann');
        expect(line(ann, [], [])).not.toContain('near it');
    });
});

test('curveTicks reads between the points and goes on past them at the average pace', () => {
    const curve: [number, number][] = [
        [100, 0],
        [200, 50],
        [400, 100],
    ];
    expect(curveTicks(curve, 150)).toBe(25);
    expect(curveTicks(curve, 300)).toBe(75);
    expect(curveTicks(curve, 700)).toBe(200);
    expect(curveTicks(curve, 70)).toBeCloseTo(-10);
});

test('lostOver of a piece that has not begun is nothing lost', () => {
    const { expect: e } = taskExpectation('bats', 10, false, REF);
    expect(lostOver(marksOf([]).marks, e).lost).toBeLessThan(0);
});
