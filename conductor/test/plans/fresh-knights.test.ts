// A fresh account's opening: which pocket or ship comes next, from every place on the way, as after a restart there.
import { describe, expect, test } from 'bun:test';
import plan, { FIRST_STOP_COINS } from '../../plans/fresh-knights';
import { viewOf, next } from '../view';
import { type World, world } from '../world';

const start = (thieving: number, coins: number, x: number, z: number, level = 0): World => {
    const w = world().player({ at: { x, z, level } }).skill('Thieving', thieving);
    return coins > 0 ? w.inv('Coins', coins, { id: 995 }) : w;
};
const fed = (w: World) =>
    w.inv('Cake', 1, { id: 1891 }).inv('Bread', 1, { id: 2309 }).inv('Chocolate slice', 1, { id: 1901 });
const at = (w: World) => next(plan, viewOf(plan, w));
/** At the stall with nothing to eat. */
const hurt = (hp: number) => at(start(55, 100, 2670, 3310).player({ hp, maxHp: 10 }));

describe('fresh-knights', () => {
    test('Men first, until the level and both fares are there', () => {
        expect(at(start(1, 25, 3222, 3218))).toBe('men');
        expect(at(start(25, 59, 3222, 3218))).toBe('men');
        expect(at(start(20, 200, 3222, 3218))).toBe('men');
        expect(at(start(25, 60, 3222, 3218))).toBe('sail-musa');
    });

    test('a restart on a deck or on the island goes on west', () => {
        expect(at(start(25, 30, 2956, 3143, 1))).toBe('off-at-musa');
        expect(at(start(25, 30, 2954, 3147))).toBe('cross-karamja-west');
        expect(at(start(25, 30, 2772, 3228))).toBe('sail-ardougne');
        expect(at(start(25, 0, 2683, 3268, 1))).toBe('off-at-ardougne');
        expect(at(start(25, 0, 2683, 3271))).toBe('to-market');
    });

    test('at the market the level says whose pocket', () => {
        expect(at(fed(start(30, 0, 2660, 3305)))).toBe('ardougne-men');
        expect(at(fed(start(40, 0, 2660, 3305)))).toBe('guards');
        expect(at(fed(start(55, 0, 2660, 3305)))).toBe('knights');
    });

    test('with no food it goes to the stall first', () => {
        expect(at(start(55, 100, 2660, 3305).player({ hp: 4, maxHp: 10 }))).toBe('to-stall');
    });

    test('hurt with nothing to eat it rests to 7 of 10 Hitpoints, not to all of them', () => {
        expect(hurt(6)).toBe('rest');
        expect(hurt(7)).toBe('refill');
    });

    test('done at its coins', () => {
        expect(plan.until!(viewOf(plan, start(80, FIRST_STOP_COINS, 2660, 3305)))).toBe(true);
        expect(plan.until!(viewOf(plan, start(80, FIRST_STOP_COINS - 1, 2660, 3305)))).toBe(false);
    });
});
