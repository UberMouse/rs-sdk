import { describe, expect, test } from 'bun:test';
import { legPace, slayerPace } from '../../../lib/now/pace';
import { KIND_YIELD, TURAEL_TASK } from '../../../lib/slayer/yield';
import { verdictOf } from '../../../tools/plan-view/now-panel';

const base = { by: 'Chaeldar', total: 80, prayerDone: false };

describe('slayerPace', () => {
    const specters = { ...base, key: 'aberrant specters' };
    test('a kind with a row of its own: its yield over the whole task', () => {
        const row = KIND_YIELD['aberrant specters']!;
        const p = slayerPace({ ...specters, xp: 1000, ticks: 2000 })!;
        expect(p.real).toBe(0.5);
        expect(p.expected).toBeCloseTo((80 * row.xp) / (row.overhead + 80 * row.ticks), 6);
        expect(p).toMatchObject({ basis: 'planned for this monster', slow: true, early: false });
    });
    test('no verdict while the way there can explain it', () => {
        expect(slayerPace({ ...specters, xp: 0, ticks: 600 })).toMatchObject({ slow: false, early: true });
    });
    test('a kind without a row: the average, and Turael is no Chaeldar', () => {
        expect(slayerPace({ ...base, key: 'bats', xp: 1, ticks: 9 })!.basis).toBe('planned over all tasks');
        expect(slayerPace({ ...base, by: 'Turael', key: 'bats', xp: 1, ticks: 9 })!.basis).toBe(
            'usual for a Turael task',
        );
    });
    test('green is for a kept pace on a kind that is worth it', () => {
        const hounds = { ...base, key: 'hellhounds', ticks: 4000 };
        const good = slayerPace({ ...hounds, xp: 60_000 })!;
        expect(good.expected).toBeCloseTo(15.5, 1);
        expect(good.poor).toBeUndefined();
        expect(verdictOf(good)).toEqual(['good', 'On pace']);
        expect(verdictOf(slayerPace({ ...hounds, xp: 100 })!)).toEqual(['bad', 'Slow']);
    });
    test('a poor kind is poor from the first tick, and Slow says more', () => {
        expect(verdictOf(slayerPace({ ...specters, xp: 0, ticks: 10 })!)).toEqual(['bad', 'Poor task']);
        expect(verdictOf(slayerPace({ ...specters, xp: 10, ticks: 9000 })!)).toEqual(['bad', 'Slow']);
    });
    test("Turael's tasks are held against his average", () => {
        const average = TURAEL_TASK.xp / TURAEL_TASK.ticks;
        expect(slayerPace({ ...specters, by: 'Turael', xp: 1, ticks: 9 })!.poor).toEqual({ average });
        const bats = slayerPace({ ...base, by: 'Turael', key: 'bats', xp: 16_000, ticks: 2000 })!;
        // under 60% of the average over all tasks, and no poor task for him
        expect(bats.expected).toBe(average);
        expect(average).toBeLessThan(0.6 * 14.3);
        expect(verdictOf(bats)).toEqual(['good', 'On pace']);
    });
    test('nothing without the XP gained', () => {
        expect(slayerPace({ ...specters, xp: null, ticks: 600 })).toBeNull();
        expect(slayerPace({ ...specters, xp: 5, ticks: 0 })).toBeNull();
    });
});

test('a leg is late well past the best run, never before', () => {
    expect(legPace(900, 1000).slow).toBe(false);
    expect(legPace(1100, 1000).slow).toBe(false);
    expect(legPace(1300, 1000).slow).toBe(true);
    expect(legPace(150, 20).slow).toBe(false);
    expect(legPace(9999, null)).toMatchObject({ slow: false, expected: null });
});
