import { describe, expect, test } from 'bun:test';
import { legPace, slayerPace } from '../../../lib/now/pace';
import { KIND_YIELD } from '../../../lib/slayer/yield';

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
