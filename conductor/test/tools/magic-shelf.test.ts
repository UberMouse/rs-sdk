import { expect, test } from 'bun:test';
import { verdict } from '../../tools/lib/magic-shelf';

test.each([
    [14_900, 2, 'YES'],
    [14_901, 2, 'DO NOT START'],
    [19_899, 2, 'DO NOT START'],
    [19_900, 2, 'NO'],
    [14_000, 0, 'NO'],
])('a public start at %i reckoned ticks with %i staffs on the shelf: %s', (ticks, staffs, said) => {
    expect(verdict(ticks, staffs).split(',')[0]).toBe(said);
});
