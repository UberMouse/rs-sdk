import { describe, expect, test } from 'bun:test';
import referenceRuns from '../../../tools/plan-view/reference-runs.json';
import {
    advance,
    AIM_TICKS,
    countRun,
    type CountOptions,
    type LegRunEnd,
    type Mark,
    type ReferenceRun,
    type RoutePart,
    type RunCount,
    type SplitRow,
    splits,
    type SplitsInput,
    type SplitsView,
    TARGET_TICKS,
} from '../../../tools/plan-view/splits';

const ended: CountOptions = { now: 0, alive: false, realTime: true };
const T = (hms: string) => Date.parse(`2026-12-23T${hms}Z`);
const mark = {
    play: (at: number, leg: string): Mark => ({ at, kind: 'play', leg }),
    tick: (at: number, tick: number): Mark => ({ at, kind: 'tick', tick }),
    on: (at: number, kind: 'in' | 'out' | 'gone' | 'stopped'): Mark => ({ at, kind }),
    save: (at: number, ticks: number, loose = false): Mark => ({ at, kind: 'save', ticks, loose }),
};

const wait = (gap: number): Mark[] => [
    mark.on(0, 'in'),
    mark.play(1000, 'harpoon-99'),
    mark.tick(4000, 10),
    mark.on(44_000, 'out'),
    mark.on(44_000 + gap, 'in'),
    mark.play(45_000 + gap, 'harpoon-99'),
    mark.tick(48_000 + gap, 10),
];

test('the record to beat and our own aim, in ticks of 400 ms', () => {
    expect([TARGET_TICKS, AIM_TICKS]).toEqual([290_525, 252_000]);
});

describe('countRun', () => {
    // mPfVqXgFu, 2026-12-23: two of the logins of knights-99, times and ticks as logged
    const knights: Mark[] = [
        mark.on(T('06:28:49.623'), 'in'),
        mark.play(T('06:28:52.294'), 'knights-99'),
        mark.tick(T('06:28:52.302'), 8),
        mark.tick(T('06:33:29.507'), 701),
        mark.on(T('06:33:30.356'), 'stopped'),
        mark.on(T('06:33:31.205'), 'gone'),
        mark.on(T('06:33:35.250'), 'in'),
        mark.play(T('06:33:37.886'), 'knights-99'),
        mark.tick(T('06:33:37.895'), 7),
        mark.tick(T('06:44:40.700'), 1664),
        mark.on(T('06:44:47.694'), 'stopped'),
    ];

    test('a leg interrupted by restarts of the supervisor is one leg: its logins add up', () => {
        const c = countRun(knights, ended);
        // 701 and the 2 to the supervisor's stop, 1664 and the 17 to its stop
        expect(c.legs).toEqual({ 'knights-99': 703 + 1681 });
        expect(c.ticks).toBe(703 + 1681);
        expect(c.loginsUnchecked).toBe(2);
        expect(c.ticking).toBe(false);
    });

    test('time logged out costs nothing, however long', () => {
        expect(countRun(wait(10_000), ended).ticks).toBe(10 + 100 + 10);
        expect(countRun(wait(3_600_000), ended)).toEqual(countRun(wait(10_000), ended));
    });

    test('a login no plan ran in counts too, for the leg before it', () => {
        // the supervisor looked in at 07:26 and logged out again: nothing left to play
        const c = countRun(
            [
                mark.play(T('07:25:40.686'), 'mithril-scimitar'),
                mark.tick(T('07:25:43.000'), 69),
                mark.on(T('07:25:46.383'), 'out'),
                mark.on(T('07:26:04.739'), 'in'),
                mark.on(T('07:26:16.946'), 'out'),
            ],
            ended,
        );
        expect(c.legs).toEqual({ 'mithril-scimitar': 69 + 8 + 30 });
    });

    test('the clock runs on to now while the run is alive, at the pace its session has shown', () => {
        const marks = [mark.on(0, 'in'), mark.play(800, 'agility-99'), mark.tick(1000, 10), mark.tick(11_000, 110)];
        const c = countRun(marks, { now: 21_000, alive: true, realTime: true });
        expect(c).toMatchObject({ ticks: 210, legs: { 'agility-99': 210 }, ticking: true, msPerTick: 100 });
        expect(countRun(marks, { now: 21_000, alive: false, realTime: true })).toMatchObject({
            ticks: 110,
            ticking: false,
            msPerTick: null,
        });
    });

    test("on a fast clock nothing is guessed from the wall clock, and the page doesn't tick on", () => {
        const marks = [mark.on(0, 'in'), mark.play(800, 'agility-99'), mark.tick(1000, 10), mark.on(90_000, 'out')];
        expect(countRun(marks, { ...ended, realTime: false }).ticks).toBe(10);
        const c = countRun(marks.slice(0, 3), { now: 90_000, alive: true, realTime: false });
        expect(c).toMatchObject({ ticks: 10, ticking: true, msPerTick: null });
        expect(advance(c, 60_000)).toBe(c);
    });

    // c6fresh2's start: the supervisor killed the first restless-ghost after 70 ticks, of which its log shows none
    const opening: Mark[] = [
        mark.on(0, 'in'),
        mark.save(1, 1),
        mark.play(2, 'skip-tutorial'),
        mark.tick(2, 9),
        mark.play(3, 'first-coins'),
        mark.tick(3, 13),
        mark.tick(3, 28),
        mark.save(4, 27),
        mark.play(5, 'restless-ghost'),
        mark.tick(5, 28),
        mark.save(6, 97),
        mark.play(7, 'first-coins'),
        mark.tick(7, 98),
        mark.tick(7, 206),
        mark.play(8, 'restless-ghost'),
        mark.tick(8, 206),
        mark.tick(8, 754),
        mark.save(9, 757),
    ];

    test('the saves are the truth, and a leg played twice gets both its stretches', () => {
        const c = countRun(opening, { ...ended, realTime: false });
        expect(c.legs).toEqual({ 'skip-tutorial': 9, 'first-coins': 18 + 109, 'restless-ghost': 70 + 551 });
        expect(c.ticks).toBe(757);
        expect(c.loginsUnchecked).toBe(0);
    });

    test('a save taken by hand behind the count is left out; one of another account state starts it again', () => {
        const more = [...opening, mark.play(10, 'waterfall-rush'), mark.tick(10, 2754)];
        const fast = { ...ended, realTime: false };
        expect(countRun([...more, mark.save(11, 900, true)], fast).ticks).toBe(countRun(more, fast).ticks);
        const again = countRun(
            [...more, mark.on(11, 'in'), mark.save(12, 40), mark.play(13, 'first-coins'), mark.tick(13, 6)],
            fast,
        );
        expect(again).toMatchObject({ ticks: 46, legs: { 'first-coins': 46 } });
    });

    test('ticks an account came with belong to no leg', () => {
        const c = countRun([mark.save(1, 99_896), mark.play(2, 'slayer-99'), mark.tick(3, 500)], ended);
        expect(c).toMatchObject({ before: 99_896, legs: { 'slayer-99': 500 }, ticks: 100_396 });
    });
});

const run = (leg: string, status: LegRunEnd['status'], prep = false): LegRunEnd => ({
    leg,
    status,
    prep,
    reason: null,
});

const states = (v: SplitsView) => v.parts.flatMap(p => p.rows).map(r => [r.leg, r.state, r.left, r.gold]);

/** A dead end of 933 ticks, and `ticks` of the leg played beside the route for its rest. */
const beside = (ticks: number, status: LegRunEnd['status']) =>
    splits({
        bot: 'mPfVqXgFu',
        parts: [{ name: 'ironman-2-fishing', legs: ['magic-to-66-blast'] }],
        references: [{ name: 'c6fresh2', ticks: 1763, legs: [['magic-to-66-blast', 1763]] }],
        count: {
            ticks: 933 + ticks,
            legs: { 'magic-to-66-blast': 933, 'magic-paladins': ticks },
            before: 0,
            current: 'magic-paladins',
            ticking: true,
            msPerTick: 400,
            loginsUnchecked: 0,
        },
        runs: [run('magic-to-66-blast', 'passed'), run('magic-paladins', status)],
        complete: false,
    })!;

describe('splits', () => {
    const parts: RoutePart[] = [
        { name: 'ironman-1-start', legs: ['waterfall-rush', 'fight-arena', 'mithril-scimitar'] },
        { name: 'ironman-2-fishing', legs: ['harpoon-99', 'zaff-fire', 'agility-99'] },
    ];
    // the figures of c6fresh2 and c6fresh1
    const references: ReferenceRun[] = [
        {
            name: 'c6fresh2',
            ticks: 14_047,
            legs: [
                ['waterfall-rush', 1999],
                ['fight-arena', 981],
                ['mithril-scimitar', 17],
                ['harpoon-99', 4048],
                ['agility-99', 7002],
            ],
        },
        {
            name: 'c6fresh1',
            ticks: 14_455,
            legs: [
                ['waterfall-rush', 1982],
                ['fight-arena', 947],
                ['mithril-scimitar', 17],
                ['harpoon-99', 4352],
                ['agility-99', 7157],
            ],
        },
    ];
    const view = (legs: Record<string, number>, runs: LegRunEnd[], more: Partial<SplitsInput & RunCount> = {}) => {
        const { bot = 'mPfVqXgFu', complete = false, ...count } = more;
        const ticks = Object.values(legs).reduce((a, b) => a + b, 0);
        const current = runs.at(-1)?.leg ?? null;
        const v = splits({
            bot,
            parts,
            references,
            runs,
            complete,
            count: { ticks, legs, before: 0, current, ticking: true, msPerTick: 400, loginsUnchecked: 0, ...count },
        })!;
        const rows = new Map(v.parts.flatMap(p => p.rows).map(r => [r.leg, r]));
        // whatever the state, the forecast's difference is the parts' and the legs' together
        expect(v.parts.reduce((a, p) => a + (p.delta ?? 0), 0)).toBe(v.delta);
        return { v, row: (leg: string): SplitRow => rows.get(leg)! };
    };

    test('a finished leg is over or under the same leg of the best run', () => {
        const { v, row } = view({ 'waterfall-rush': 2551, 'fight-arena': 900 }, [
            run('waterfall-rush', 'done'),
            run('fight-arena', 'done'),
        ]);
        expect(row('waterfall-rush')).toMatchObject({ state: 'done', delta: 552, gold: false });
        expect(row('fight-arena')).toMatchObject({ state: 'done', delta: -81, gold: true });
        expect(v.delta).toBe(552 - 81);
        expect(v.forecast).toBe(14_047 + 552 - 81);
        expect(v.room).toBe(TARGET_TICKS - v.forecast);
        expect(v.aimRoom).toBe(AIM_TICKS - v.forecast);
        expect(v).toMatchObject({ legsDone: 2, legsLeft: 3 });
    });

    test('gold takes the fastest of every run, not only the best one', () => {
        const { row } = view({ 'fight-arena': 960 }, [run('fight-arena', 'done')]);
        expect(row('fight-arena')).toMatchObject({ delta: -21, gold: false });
    });

    test('a leg being played says nothing until it is over budget, then the forecast moves with each tick', () => {
        const playing = [run('waterfall-rush', 'open')];
        expect(view({ 'waterfall-rush': 1500 }, playing).row('waterfall-rush')).toMatchObject({
            state: 'playing',
            delta: null,
            left: 499,
        });
        expect(view({ 'waterfall-rush': 1500 }, playing).v.delta).toBe(0);
        expect(view({ 'waterfall-rush': 2010 }, playing).row('waterfall-rush')).toMatchObject({
            state: 'playing',
            delta: 11,
            left: 0,
        });
        expect(view({ 'waterfall-rush': 2010 }, playing).v.delta).toBe(11);
        const live = { ticks: 1990, legs: { a: 1990 }, before: 0, current: 'a', ticking: true, loginsUnchecked: 0 };
        expect(advance({ ...live, msPerTick: 400 }, 4200)).toMatchObject({ ticks: 2000, legs: { a: 2000 } });
    });

    test('a leg put off keeps what it cost, and its rest stays in the forecast until it is played', () => {
        const legs = { 'waterfall-rush': 1999, 'fight-arena': 392, 'mithril-scimitar': 17 };
        const failed = [run('waterfall-rush', 'done'), run('fight-arena', 'failed'), run('fight-arena', 'failed')];
        const off = view(legs, [...failed, run('mithril-scimitar', 'open')]);
        expect(off.row('fight-arena')).toMatchObject({ state: 'put-off', delta: null, left: 589, tries: 2 });
        expect(off.v.delta).toBe(0);
        // played later, out of its place: against the same leg all the same
        const later = view({ ...legs, 'fight-arena': 392 + 905 }, [
            ...failed,
            run('mithril-scimitar', 'done'),
            run('fight-arena', 'done'),
        ]);
        expect(later.row('fight-arena')).toMatchObject({ state: 'done', delta: 316, tries: 3 });
        expect(later.v.delta).toBe(316);
    });

    test('a leg stopped from outside is done once the route goes on to a later one, not when it goes back', () => {
        // mPfVqXgFu: stopped with Agility at 99, and the next route started at rune-mysteries
        const on = view({ 'harpoon-99': 5703, 'agility-99': 100 }, [
            run('harpoon-99', 'open'),
            run('agility-99', 'open'),
        ]);
        expect(on.row('harpoon-99')).toMatchObject({ state: 'done', delta: 1655 });
        const back = view({ 'harpoon-99': 807, 'mithril-scimitar': 2 }, [
            run('harpoon-99', 'open'),
            run('mithril-scimitar', 'open'),
        ]);
        expect(back.row('harpoon-99')).toMatchObject({ state: 'put-off', left: 4048 - 807 });
    });

    test('a leg played beside the route does not settle the one stopped before it', () => {
        // mPfVqXgFu: the route stopped 5 ticks into a leg, then `magic-paladins` was started as a route of its own
        const { row } = view({ 'agility-99': 100, 'magic-paladins': 300 }, [
            run('agility-99', 'open'),
            run('magic-paladins', 'open'),
        ]);
        expect(row('agility-99')).toMatchObject({ state: 'put-off', gold: false });
        expect(row('agility-99').left).toBeGreaterThan(0);
    });

    test('a leg played beside the route uses up the rest of the dead end it is for', () => {
        expect(beside(300, 'open').forecast).toBe(1763);
        expect(beside(900, 'open').forecast).toBe(1833);
        expect(beside(300, 'done')).toMatchObject({ forecast: 1233, legsLeft: 0 });
        expect(beside(300, 'done').parts[0]!.rows[0]).toMatchObject({ state: 'done', gold: false });
    });

    test('a leg left in a dead end is not done: the forecast still counts its rest', () => {
        const { v, row } = view({ 'harpoon-99': 807, 'agility-99': 100 }, [
            run('harpoon-99', 'passed'),
            run('agility-99', 'open'),
        ]);
        expect(row('harpoon-99')).toMatchObject({ state: 'passed', left: 4048 - 807 });
        expect(v.parts[1]!.done).toBe(false);
    });

    test('the leg that takes a dead end over uses up its rest, then settles it: no gold, no saving before', () => {
        const magic = (legs: Record<string, number>, rest: LegRunEnd[]) =>
            splits({
                bot: 'mPfVqXgFu',
                parts: [
                    { name: 'ironman-2-fishing', legs: ['magic-to-66-blast', 'guild-runes-teleport', 'agility-99'] },
                    { name: 'ironman-4-unlocks', legs: ['magic-to-66', 'guild-runes-teleport-late', 'yew-kit'] },
                ],
                references: [
                    {
                        name: 'c6fresh2',
                        ticks: 9266,
                        legs: [
                            ['magic-to-66-blast', 1763],
                            ['guild-runes-teleport', 501],
                            ['agility-99', 7002],
                        ],
                    },
                ],
                runs: [run('magic-to-66-blast', 'passed'), run('agility-99', 'done'), ...rest],
                complete: false,
                count: {
                    ticks: Object.values(legs).reduce((a, b) => a + b, 0),
                    legs,
                    before: 0,
                    current: rest.at(-1)?.leg ?? 'agility-99',
                    ticking: true,
                    msPerTick: 400,
                    loginsUnchecked: 0,
                },
            })!;
        const played = { 'magic-to-66-blast': 933, 'agility-99': 7002 };
        const open = magic(played, []);
        expect(open.delta).toBe(0);
        // the Guild's door needs the Magic too, so its runes are not saved yet
        expect(states(open).slice(0, 2)).toEqual([
            ['magic-to-66-blast', 'passed', 830, false],
            ['guild-runes-teleport', 'todo', 501, false],
        ]);
        const under = magic({ ...played, 'magic-to-66': 600 }, [run('magic-to-66', 'open')]);
        expect(under.delta).toBe(0);
        const done = magic({ ...played, 'magic-to-66': 1000 }, [run('magic-to-66', 'done')]);
        expect(done.delta).toBe(933 + 1000 - 1763);
        expect(states(done).slice(0, 2)).toEqual([
            ['magic-to-66-blast', 'done', 0, false],
            ['guild-runes-teleport', 'todo', 501, false],
        ]);

        const late = 'guild-runes-teleport-late';
        const early = 'guild-runes-teleport';
        const afterMagic = { ...played, 'magic-to-66': 1000 };
        const trained = run('magic-to-66', 'done');
        const buying = magic({ ...afterMagic, [late]: 200 }, [trained, run(late, 'open')]);
        expect(states(buying)[1]).toEqual([early, 'todo', 301, false]);
        expect(buying.forecast).toBe(done.forecast);
        const bought = magic({ ...afterMagic, [late]: 480 }, [trained, run(late, 'done')]);
        expect(states(bought)[1]).toEqual([early, 'met', 0, false]);
        expect(bought.forecast).toBe(done.forecast - 21);
        const skipped = magic({ ...afterMagic, 'yew-kit': 1 }, [trained, run('yew-kit', 'open')]);
        expect(states(skipped)[1]).toEqual([early, 'met', 0, false]);
        const boughtEarly = magic({ ...played, [early]: 490 }, [run(early, 'done')]);
        expect(states(boughtEarly)[1]).toEqual([early, 'done', 0, true]);
    });

    test('a leg the best run never had is all extra, and shows only once played', () => {
        expect(view({}, []).row('zaff-fire')).toBeUndefined();
        const { v, row } = view({ 'harpoon-99': 4048, 'zaff-fire': 120 }, [
            run('harpoon-99', 'done'),
            run('zaff-fire', 'done'),
        ]);
        expect(row('zaff-fire')).toMatchObject({ best: null, delta: 120, gold: false });
        expect(v.parts[1]!.delta).toBe(120);
    });

    test('a leg the route passed by as met saves its ticks, unless one put off before it may hold it up', () => {
        const met = view({ 'waterfall-rush': 1999, 'mithril-scimitar': 5 }, [
            run('waterfall-rush', 'done'),
            run('mithril-scimitar', 'open'),
        ]);
        expect(met.row('fight-arena')).toMatchObject({ state: 'met', delta: -981 });
        const waits = view({ 'waterfall-rush': 422, 'mithril-scimitar': 5 }, [
            run('waterfall-rush', 'failed'),
            run('mithril-scimitar', 'open'),
        ]);
        expect(waits.row('fight-arena')).toMatchObject({ state: 'todo', delta: null, left: 981 });
    });

    test('a leg already done that is started again, or prepared again, is being played', () => {
        const legs = { 'waterfall-rush': 1999, 'mithril-scimitar': 341 };
        const done = [run('waterfall-rush', 'done'), run('mithril-scimitar', 'done')];
        expect(view(legs, [...done, run('mithril-scimitar', 'open')]).row('mithril-scimitar').state).toBe('playing');
        expect(view(legs, [...done, run('mithril-scimitar', 'done', true)]).row('mithril-scimitar').state).toBe(
            'playing',
        );
        expect(view(legs, done, { ticking: false }).row('mithril-scimitar').state).toBe('done');
    });

    test('a finished route leaves nothing open, and a reference run is held against the others', () => {
        const legs = Object.fromEntries(references[0]!.legs);
        const runs = Object.keys(legs).map(leg => run(leg, 'done'));
        const { v } = view(legs, runs, { bot: 'c6fresh2', complete: true, ticking: false });
        expect(v.best.name).toBe('c6fresh1');
        expect(v).toMatchObject({ ticks: 14_047, forecast: 14_047, delta: 14_047 - 14_455, legsLeft: 0 });
    });

    test('a leg the route no longer has keeps its row', () => {
        const { v, row } = view({ 'old-leg': 50 }, [run('old-leg', 'done')]);
        expect(row('old-leg').delta).toBe(50);
        expect(v.parts.at(-1)!.name).toBe('outside the route');
    });
});

describe('the reference runs', () => {
    const runs = new Map((referenceRuns as unknown as ReferenceRun[]).map(r => [r.name, r]));

    test('end where their last saves say, and their legs add up to that', () => {
        expect(runs.get('c6fresh2')!.ticks).toBe(228_656);
        expect(runs.get('c6fresh1')!.ticks).toBe(252_610);
        for (const r of runs.values()) expect(r.legs.reduce((a, [, t]) => a + t, 0)).toBe(r.ticks);
    });

    test('have the legs of the hand-made comparison (reports/fresh-run-3.md)', () => {
        const legs = new Map(runs.get('c6fresh2')!.legs);
        const at = (leg: string) => legs.get(leg);
        expect([at('waterfall-rush'), at('agility-99'), at('slayer-99'), at('body-runecraft-99')]).toEqual([
            1999, 7002, 67_865, 41_199,
        ]);
        expect(at('skip-tutorial')! + at('first-coins')! + at('restless-ghost')!).toBe(757);
    });
});
