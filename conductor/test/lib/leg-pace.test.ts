import type { LogEvent } from '../../lib/run-logs';
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    BETWEEN_TASKS_TICKS,
    curveTicks,
    LOST_TICKS,
    NONE_TICKS,
    type LegPace,
    lostOver,
    marksOf,
    PACE_REFERENCE,
    PACE_SLACK,
    type PaceInput,
    paceFindings,
    type PaceReference,
    readReference,
    taskExpectation,
    UNMEASURED_TICKS,
    withoutExpectation,
} from '../../lib/leg-pace';
import { check } from '../../lib/run-watchdog';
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
    test('one slow stretch has one key until its loss is 4 times that; the next one has its own', () => {
        expect(keyOf(...idle(2))).toBe(keyOf(['work', 800], ['work', 390])!);
        expect(keyOf(...idle(5))).toBe(keyOf(...idle(2))!);
        expect(keyOf(...idle(6))).toBe(`${keyOf(...idle(2))}:x4`);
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

describe('a leg of another route', () => {
    const slow = log(['work', 5000]);
    const own = { ...REF, legs: { quest: [...REF.legs.quest!, { ticks: 4000, run: 's1', route: 'skill-x' }] } };
    const signals = (route: string | undefined, reference = REF, events = slow) =>
        find(events, { leg: 'quest', ...(route && { route }), reference }).map(f => f.signal);
    test('is not held to the figure of that name in this one: it has none', () => {
        expect(signals('skill-x')).toEqual(['unmeasured']);
        expect(signals('skill-x', REF, log(['work', UNMEASURED_TICKS - 1]))).toEqual([]);
    });
    test('is held to its own, and is slow by it', () => {
        expect(signals('skill-x', own)).toEqual([]);
        expect(signals('skill-x', own, log(['work', 4000 * PACE_SLACK + LOST_TICKS]))).toEqual(['lowrate']);
    });
    test('the maxing route in parts, or not named, is the maxing route', () => {
        for (const route of [undefined, 'ironman', 'ironman-8-slayer', 'ironman-opening'])
            expect(signals(route, own)).toEqual(['lowrate']);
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
    test('a plan of two stages: each is held to its own skill, and the time of the other is not its own', () => {
        const stages = [{ phases: ['walk', 'forge'], skill: 'Smithing', xpPerHour: 180_000 }];
        const rate = { method: 'm', skill: 'Mining', xpPerHour: 90_000, stages };
        const by = (...steps: Step[]) =>
            paceFindings({ plan: 'p', events: log(...steps), phaseEvents: [], pace: { leg: 'new' }, methodRate: rate });
        const mined: Step = ['work', 5000, { Mining: 50_000 }];
        expect(by(mined, ['walk', 100], ['forge', 5000, { Smithing: 100_000 }])).toEqual([]);
        expect(by(mined, ['walk', 100], ['forge', 5000, { Smithing: 30_000 }])).toMatchObject([
            { signal: 'lowrate', detail: { expected: expect.closeTo(20, 1), ticks: 5100, xp: 30_000 } },
        ]);
        expect(by(['work', 5000, { Mining: 20_000 }])).toMatchObject([{ detail: { xp: 20_000 } }]);
        // and back at the first one
        expect(by(mined, ['forge', 5000], mined)).toEqual([]);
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
        expect(untasked(from)[0]!.evidence).toContain('the way to the next Slayer task');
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
    test('players near for half of the reports or more are counted, never named', () => {
        const events = [...log({ slayer: 'bats' }), { t: 1, type: 'phase-start', phase: 'work', tick: 0 }];
        const ann = [{ name: 'Ann' }];
        const line = (...near: { name: string }[][]) =>
            find(
                events,
                { leg: 'slayer' },
                near.map((p, i) => seenBy(i, p)),
            )[0]!.evidence;
        expect(line(ann, [])).toContain('other players near it: up to 1 at a time');
        expect(line(ann, [])).not.toContain('Ann');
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

test('a file of figures that is cut off or not whole gives none, and says so once', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'pace-')), 'leg-pace.json');
    const said: string[] = [];
    const read = () => readReference(file, l => said.push(l));
    expect(read()).toEqual({ legs: {}, kinds: {} });
    for (const text of ['{"legs": {"a": [{"ti', '{"legs": {}}']) {
        writeFileSync(file, text);
        expect(read()).toEqual({ legs: {}, kinds: {} });
    }
    expect(said).toHaveLength(3);
    // one bad figure costs no other
    writeFileSync(file, '{"legs": {"a": [], "b": [{"ticks": 5, "run": "r"}]}, "kinds": {}}');
    expect(Object.keys(read().legs)).toEqual(['b']);
    expect(Object.keys(PACE_REFERENCE.legs).length).toBeGreaterThan(20);
});

const fish = (...parts: [ticks: number, perTick: number][]) =>
    log(
        ...parts.flatMap(([ticks, perTick]) =>
            Array.from({ length: ticks / 250 }, (): Step => ['work', 250, { Fishing: 250 * perTick }]),
        ),
    );
/** The keys said while the run goes on, each once. */
const saidOver = (events: LogEvent[], leg: string) => [
    ...new Set(events.flatMap((_, i) => find(events.slice(0, i + 1), { leg })).map(f => f.key)),
];
describe('repeats', () => {
    test('a stretch that goes on is said again at 4 and 16 times its loss', () => {
        expect(saidOver(fish([10_000, 0]), 'fish').map(k => k.split(':').slice(3).join())).toEqual(['', 'x4', 'x16']);
    });
    test('after a fair while on pace the next slow stretch is said by itself', () => {
        const keys = saidOver(fish([2500, 2], [4500, 10.5], [4000, 1.5]), 'fish');
        expect(new Set(keys.map(k => k.split(':')[2])).size).toBe(2);
    });
    test('a short while on pace starts none', () => {
        const keys = saidOver(fish([2500, 2], [1000, 10], [1500, 2]), 'fish');
        expect(new Set(keys.map(k => k.split(':')[2])).size).toBe(1);
    });
    test('a leg held to its ticks alone is said again as they grow', () => {
        expect(saidOver(fish([6000, 0]), 'quest').length).toBe(2);
    });
});

/** Tasks of 37 bats, each at `times` its ticks, with a way of `way` ticks to the master after it. */
const tasks = (n: number, times: number, way: number) =>
    log(
        ...Array.from({ length: n }, (): Step[] => [
            { slayer: 'bats', left: 37 },
            ['work', 800 * times, { Slayer: 800 * REFERENCE_XP_PER_TICK.prayerDone }],
            { slayer: null },
            ['walk', way],
        ]).flat(),
    );
const whole = (events: LogEvent[]) =>
    find(events, {
        leg: 'slayer',
        reference: { legs: {}, kinds: { bats: { xp: 13.6, ticks: 1, overhead: 160, tasks: 1, runs: ['r'] } } },
    });
describe('a Slayer leg as a whole', () => {
    test('many tasks that are each a little slow add up to an alarm', () => {
        expect(whole(tasks(2, 1.7, 160))).toEqual([]);
        expect(whole(tasks(16, 1.7, 160))[0]!.evidence).toContain('all its tasks as one');
    });
    test('a task that ends inside a long fight is no loss: its XP comes when the fight ends', () => {
        const fight = { t: 1, type: 'phase-start', phase: 'work', tick: 0 };
        const ended = { t: 9, type: 'slayer', event: 'completed', task: null, tick: 3400 };
        const [start, first] = log({ slayer: 'bats', left: 37 });
        expect(whole([start!, first!, fight, ended])).toEqual([]);
    });
    test('and so do long ways to the master', () => {
        expect(whole(tasks(12, 1, 700))[0]!.evidence).toContain('all its tasks as one');
    });
    test('tasks at their pace never do', () => {
        expect(whole(tasks(40, 1, 160))).toEqual([]);
    });
});

const estimate = () => {
    throw new Error('no map');
};
const pace = (runs: LegPace[]) => ({ leg: 'fish', startXp: {}, reference: { ...REF, legs: { fish: runs } } });
test('one check that throws costs no other', () => {
    const events = [...fishing(1), { t: 60_000, type: 'phase-start', phase: 'work', tick: 50_000, runId: 'r' }];
    const bad = { ticks: 1, run: 'r', skills: ['Fishing'], curve: [] } as LegPace;
    const at = { events, now: 1e9, estimate: estimate as never };
    expect(() => check({ ...at, pace: pace([bad]) })).not.toThrow();
    expect(() => check({ ...at, pace: pace([]) })).not.toThrow();
});

describe('a leg that has earned nothing', () => {
    // 500 ticks to the first XP, 100 of them its walk
    const late: PaceReference = {
        ...REF,
        legs: {
            fish: [
                {
                    ...fishRun('r', 10_000),
                    curve: [
                        [0, 0],
                        [1000, 500],
                        [100_000, 10_000],
                    ],
                    lump: 600,
                },
            ],
        },
    };
    const said = (...s: Step[]) => find(log(...s), { leg: 'fish', reference: late }).map(f => f.key);
    test('is said once its work is NONE_TICKS longer than its reference took to the first', () => {
        expect(said(['work', 500 + NONE_TICKS - 1])).toEqual([]);
        expect(said(['work', 500 + NONE_TICKS])).toEqual(['lowrate:fish:none']);
        expect(find(log(['work', 700]), { leg: 'fish', reference: late })[0]!.evidence).toBe(
            'fish has earned no Fishing XP in the 700 ticks since it began, where the first came after 500 in its reference',
        );
    });
    test('its walks and banks do not count, nor does any XP of its own skill leave it so', () => {
        expect(said(['walk', 400], ['work', 500])).toEqual([]);
        expect(said(['work', 100, { Fishing: 1 }], ['work', 650])).toEqual([]);
        expect(said(['work', 100, { Cooking: 90 }], ['work', 650])).toEqual(['lowrate:fish:none']);
    });
    test('goes by the first XP of the reference, not by the next point its curve kept', () => {
        const legs = { fish: late.legs.fish!.map(p => ({ ...p, first: 300 })) };
        const at = (ticks: number) => find(log(['work', ticks]), { leg: 'fish', reference: { ...late, legs } }).length;
        expect([at(300 + NONE_TICKS - 1), at(300 + NONE_TICKS)]).toEqual([0, 1]);
    });
    test('said in an earlier try, it hides no other finding and is not said again', () => {
        const events = log(...Array.from({ length: 5 }, (): Step => ['work', 200]));
        const wall = events.map(e => ({ ...e, t: e.t * 400, ...(e.type === 'phase-end' && { durationMs: 80_000 }) }));
        const now = wall.at(-1)!.t + 1;
        const at = (...keys: string[]) =>
            check({ events: wall, now, pace: { leg: 'fish', startXp: {}, reference: late, said: new Set(keys) } }).map(
                f => f.key.split(':')[0],
            );
        expect(at()).toEqual(['lowrate']);
        expect(at('lowrate:fish:none')).toEqual(['loop']);
    });
    test('said in this run already, it hides what shows after it no more', () => {
        const events = log(...Array.from({ length: 5 }, (): Step => ['work', 200]));
        const wall = events.map(e => ({ ...e, t: e.t * 400, ...(e.type === 'phase-end' && { durationMs: 80_000 }) }));
        const now = wall.at(-1)!.t + 1;
        const told = { t: now - 1, type: 'watchdog', signal: 'lowrate', key: 'lowrate:fish:none' };
        const held = { leg: 'fish', startXp: {}, reference: late };
        const at = (e: LogEvent[]) => check({ events: e, now, pace: held }).map(f => f.signal);
        expect(at(wall)).toEqual(['lowrate']);
        expect(at([...wall, told])).toEqual(['loop', 'lowrate']);
    });
    test('a leg that is slow already is said once', () => {
        expect(said(['work', 3000])).toEqual([expect.stringMatching(/^lowrate:fish:0/)]);
    });
});
