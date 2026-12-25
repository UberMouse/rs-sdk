import { describe, expect, test } from 'bun:test';
import { countRun, type CountOptions, type Mark } from '../../../tools/plan-view/splits';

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
});
