import type { LogEvent } from '../../lib/run-logs';
import { describe, expect, test } from 'bun:test';
import type { Mark, PaceReference } from '../../lib/leg-pace';
import { LEG_REFILL } from '../../lib/runs';
import { gotNowhere } from '../../lib/wake';
import { type EndedLeg, legReport, partsOf, troubleOf, type Try } from '../../lib/leg-report';

const PHASES = [
    { phase: 'go', task: 'travel' },
    { phase: 'dig', task: 'mining' },
    { phase: 'rest', task: 'wait' },
];
type Step = [phase: string, ticks: number, o?: { xp?: number; failed?: boolean; reports?: LogEvent[] }];
const report = (tick: number, x: number) => ({ t: 0, type: 'progress', tick, pos: { x }, gained: '', inventory: {} });

/** What the game said, with a player in it: it is in a log, never in a report. */
const SAID = 'Bob stole the last one: 12 coins left';
/** A plan run of these phase runs one after another; `result` is the dead end it stopped at, null for one that got done. */
function run(steps: Step[], result: string | null | undefined = null, open?: Step): Try {
    const reports = new Map<string, LogEvent[]>();
    const events: LogEvent[] = [{ t: 0, type: 'start', phases: PHASES }];
    let tick = 0;
    const start = ([phase, , o]: Step, i: number | string) => {
        reports.set(`log${i}`, o?.reports ?? []);
        events.push({ t: 0, type: 'phase-start', phase, tick, logFile: `log${i}` });
    };
    for (const [i, s] of steps.entries()) {
        start(s, i);
        tick += s[1];
        const { xp = 0, failed = false } = s[2] ?? {};
        events.push({
            t: 0,
            type: 'phase-end',
            phase: s[0],
            tick,
            status: failed ? 'failed' : 'done',
            reason: SAID,
            xpGained: { Mining: xp },
        });
    }
    if (open) start(open, 'open');
    if (result !== undefined)
        events.push({
            t: 0,
            type: 'result',
            status: result === null ? 'done' : 'failed',
            reason: SAID,
            ...(result !== null && { deadEnd: result }),
        });
    return { events, trouble: troubleOf(events), progress: f => reports.get(f) ?? [] };
}
const at = (xp: number): Mark => ({ tick: 0, xp: { Mining: xp }, away: 0, edge: true });
const reference = (ticks: number, parts = { road: 200, still: 0, failed: 0, work: ticks - 200 }): PaceReference => ({
    legs: { a: [{ ticks, run: 'best', parts }] },
    kinds: {},
});
const say = (tries: Try[], o: Partial<EndedLeg> = {}) =>
    legReport({
        leg: 'a',
        tries,
        from: at(0),
        to: at(0),
        last: at(0),
        // all but the last from the start on
        starts: tries.map((_, i) => (i === tries.length - 1 ? (o.last ?? at(0)) : at(0))),
        between: 0,
        reference: reference(1000),
        ...o,
    });
/** The leg is there for Mining XP, and none is made. */
const nothingMade: PaceReference = {
    legs: {
        a: [
            {
                ...reference(1000).legs.a![0]!,
                skills: ['Mining'],
                curve: [
                    [0, 0],
                    [100, 1000],
                ],
            },
        ],
    },
    kinds: {},
};
const DIG = (ticks: number): Step => ['dig', ticks, { xp: 5 }];

/** The report of the nth try that ended for want of a vial. */
const noVial = (n: number) => say(Array.from({ length: n }, () => run([DIG(450)], 'no-vial')));

describe('where the ticks of a run went', () => {
    test('each phase run by its task, and one that failed with nothing gained apart', () => {
        const t = run([
            ['go', 10],
            DIG(20),
            ['rest', 5],
            ['dig', 7, { failed: true }],
            ['dig', 3, { failed: true, xp: 1 }],
        ]);
        expect(partsOf(t)).toEqual({ road: 10, still: 5, failed: 7, work: 23 });
    });
    test('half a minute without a step, an item or XP is standing still', () => {
        const reports = [report(0, 1), report(75, 1), report(150, 2)];
        expect(partsOf(run([['dig', 160, { xp: 5, reports }]]))).toMatchObject({ still: 75, work: 85 });
    });
    test('a try that failed and gained nothing was for nothing, its walks too', () => {
        expect(
            partsOf(
                run(
                    [
                        ['go', 10],
                        ['rest', 5],
                    ],
                    'dead',
                ),
            ),
        ).toEqual({ road: 0, still: 0, failed: 15, work: 0 });
    });
    test('a run that was killed is counted up to its last report', () => {
        const t = run([DIG(20)], undefined, ['dig', 0, { reports: [report(30, 1), report(120, 2)] }]);
        expect(partsOf(t).work).toBe(120);
    });
});

const died = () => ({ ...run([DIG(10)], 'x'), trouble: 'died, last dig (mining)' });

describe('the report', () => {
    test('is for a leg over its figure by both the ticks and the share', () => {
        expect(say([run([['go', 200], DIG(1050)])])).toBeNull();
        expect(say([run([['go', 200], DIG(2050)])], { reference: reference(2000) })).toBeNull();
        expect(say([run([['go', 200], DIG(1051)])])).toBe(
            'a done: 1251 ticks, figure 1000; against best (1000): the work itself +251',
        );
    });
    test('puts what cost most first, and leaves the small differences out', () => {
        expect(say([run([['go', 500], DIG(820), ['rest', 100]])])).toEndWith(
            'walking and banking +300, standing or waiting +100',
        );
    });
    test('adds the tries up, and says the time between them apart', () => {
        const line = say([run([['go', 400]], 'no gate'), run([['go', 200], DIG(800)])], { between: 70 })!;
        expect(line).toContain('1400 ticks in 2 tries with 70 ticks of waits or other legs between, figure 1000');
        expect(line).toEndWith('failed tries +400');
    });
    test('a leg that ended short is said, over its figure or not, and without one', () => {
        const tries = [run([DIG(10)], 'no-serum')];
        expect(say(tries)).toBe('a ENDED SHORT: 10 ticks, figure 1000; dead end no-serum');
        expect(say(tries, { leg: 'new' })).toBe('new ENDED SHORT: 10 ticks, no figure for it; dead end no-serum');
    });
    test('the same trouble again is not said again, another one is', () => {
        expect(say([run([DIG(10)], 'no-bread'), run([DIG(12)], 'no-bread')])).toBeNull();
        expect(say([run([DIG(10)], 'no-cake'), run([DIG(12)], 'no-bread')])).toContain('no-bread');
    });
    test('the same trouble is said once more when it takes the leg over its figure', () => {
        expect(noVial(2)).toBeNull();
        expect(noVial(3)).toContain('ENDED SHORT: 1350 ticks in 3 tries');
        expect(noVial(4)).toBeNull();
    });
    test('the same death is said every time', () => {
        expect(say([died(), died(), died()])).toBe(
            'a ENDED SHORT: 30 ticks in 3 tries, figure 1000; died, last dig (mining)',
        );
    });
    test('a try that made none of its XP says so, whatever the ones before it made', () => {
        const curve: [number, number][] = [
            [0, 0],
            [100, 1000],
        ];
        const legs = { a: [{ ...reference(1000).legs.a![0]!, skills: ['Mining'], curve }] };
        const tries = [run([DIG(500)], 'no-bread'), run([['dig', 400, { failed: true }]], 'no-ore')];
        const line = (last: number) => say(tries, { to: at(50), last: at(last), reference: { legs, kinds: {} } });
        expect(line(50)).toContain('figure 500, none of its XP made this time; dead end no-ore');
        expect(line(40)).toContain('figure 500; dead end no-ore');
    });
    test('the same trouble is said again by a try that made no XP where those before it did', () => {
        const curve: [number, number][] = [
            [0, 0],
            [100, 1000],
        ];
        const legs = { a: [{ ...reference(1000).legs.a![0]!, skills: ['Mining'], curve }] };
        const tries = [run([DIG(300)], 'no-ore'), run([['dig', 100]], 'no-ore')];
        const line = (last: number, to: number) =>
            say(tries, { to: at(to), last: at(last), reference: { legs, kinds: {} } });
        expect(line(50, 50)).toContain('none of its XP made this time; dead end no-ore');
        expect(line(80, 90)).toBeNull();
        // no try has made any: the first has said so
        expect(line(0, 0)).toBeNull();
        // 50 XP, none, none: the second said so
        const third = say([...tries, run([['dig', 50]], 'no-ore')], {
            to: at(50),
            last: at(50),
            starts: [at(0), at(50), at(50)],
            reference: { legs, kinds: {} },
        });
        expect(third).toBeNull();
    });
    test('a leg with none of its XP is not held to a share of nothing', () => {
        const curve: [number, number][] = [
            [0, 0],
            [100, 1000],
        ];
        const best = { ...reference(1000).legs.a![0]!, skills: ['Mining'], curve };
        const line = say([run([['dig', 864, { failed: true }]], 'no-ore')], {
            reference: { legs: { a: [best] }, kinds: {} },
        });
        expect(line).toBe('a ENDED SHORT: 864 ticks, none of its XP made; dead end no-ore, last dig (mining)');
    });
    test('a leg without a figure that got done says nothing', () => {
        expect(say([run([DIG(90_000)])], { leg: 'new' })).toBeNull();
    });
});

describe('why a leg ended short', () => {
    const failed = run([['dig', 5, { failed: true }]], 'no-serum').events;
    test('a dead end the route goes on after is a planned one', () => {
        const passed = { leg: 'a', status: 'done', goalMet: false };
        expect(troubleOf(failed, passed)).toBe('planned dead end no-serum');
        expect(troubleOf(run([DIG(5)]).events, passed)).toBe("played to its end, the leg's goal is not met");
        expect(troubleOf(failed, { ...passed, goalMet: true })).toBeNull();
    });
    test('one the route fetches for and plays on after is a planned one too', () => {
        const refilled = [...failed, { t: 0, type: LEG_REFILL }];
        for (const outcome of [undefined, { leg: 'a', status: 'failed', code: 'no-phase' }])
            expect(troubleOf(refilled, outcome)).toBe('planned dead end no-serum');
        const flat = { ...run([['dig', 19]], 'no-serum'), trouble: troubleOf(refilled) };
        expect(gotNowhere(say([flat], { reference: nothingMade })!)).toBe(false);
        expect(gotNowhere(say([{ ...flat, trouble: troubleOf(failed) }], { reference: nothingMade })!)).toBe(true);
    });
    test('is told by our own names, never in the words of the log', () => {
        expect(troubleOf(failed)).toBe('dead end no-serum, last dig (mining)');
        const refused = 'trade: buy Bob x1 failed (out-of-stock, got 0): Bob is out of stock';
        const shop = failed.map(e => (e.type === 'phase-end' ? { ...e, reason: refused } : e));
        expect(troubleOf(shop)).toBe('dead end no-serum, last dig (mining: out-of-stock)');
    });
    test("the route's word goes before the plan's", () => {
        expect(troubleOf(failed, { leg: 'a', status: 'done', goalMet: true })).toBeNull();
        const done = run([DIG(5)]).events;
        expect(troubleOf(done)).toBeNull();
        expect(troubleOf(done, { leg: 'a', status: 'done', goalMet: false })).toContain('goal is not met');
        expect(troubleOf([], { leg: 'a', status: 'failed', code: 'deaths' })).toBe('deaths');
    });
    test('a run that was stopped from outside is no end of the leg', () => {
        const killed: LogEvent[] = [{ t: 0, type: 'result', status: 'error', reason: 'killed by SIGTERM' }];
        expect(troubleOf(killed)).toBeNull();
    });
});
