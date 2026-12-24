// A fresh account's opening: which pocket or ship comes next, from every place on the way, as after a restart there.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import plan, { FIRST_STOP_COINS, JAIL_CHAOS } from '../../plans/fresh-knights';
import marketCoins from '../../plans/market-coins';
import { readRecording, StateDecoder } from '../../core/drivers/recording';
import { simulatePlan } from '../simulate';
import { viewOf, next, paramsOf } from '../view';
import { type World, world } from '../world';

const start = (thieving: number, coins: number, x: number, z: number, level = 0): World => {
    const w = world().player({ at: { x, z, level } }).levels({ Thieving: thieving, Magic: 1 });
    return coins > 0 ? w.inv('Coins', coins, { id: 995 }) : w;
};
const fed = (w: World) =>
    w.inv('Cake', 1, { id: 1891 }).inv('Bread', 1, { id: 2309 }).inv('Chocolate slice', 1, { id: 1901 });
const at = (w: World) => next(plan, viewOf(plan, w));
/** At the stall with nothing to eat. */
const hurt = (hp: number) => at(start(55, 100, 2670, 3310).player({ hp, maxHp: 10 }));
const chaos = (w: World, n: number) => w.inv('Chaos rune', n, { id: 562 });
const over = (coins: number, runes: number) =>
    plan.until!(viewOf(plan, start(80, coins, 2660, 3305).inv('Chaos rune', runes, { id: 562 })));

const from = (x: number, z: number, level = 0) => next(marketCoins, viewOf(marketCoins, start(93, 700, x, z, level)));
const below = (maxHp: number, name = 'paladins') =>
    Number(paramsOf(plan, name, viewOf(plan, start(85, 0, 2585, 3289, 1).player({ hp: 5, maxHp }))).eatBelow);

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

    test('Paladins last: once their own coins make up the rest, with food for them', () => {
        const enough = start(85, FIRST_STOP_COINS - 6_500, 2660, 3305);
        expect(at(fed(start(85, 5_000, 2660, 3305)))).toBe('knights');
        expect(at(fed(enough))).toBe('stock-up');
        // food for every pocket left, one trip where the pack holds it, and the tutorial's gifts make the room
        expect(at(enough.inv('Tinderbox', 1, { id: 590 }))).toBe('drop-gifts');
        const market = start(85, FIRST_STOP_COINS - 6_500, 2670, 3310);
        expect(at(market.inv('Cake', 12, { id: 1891 }))).toMatch(/^(steal|refill)$/);
        expect(at(chaos(market, 1).inv('Cake', 26, { id: 1891 }))).toBe('paladins');
        const last = chaos(start(85, FIRST_STOP_COINS, 2670, 3310), JAIL_CHAOS - 10);
        expect(at(last.inv('Cake', 5, { id: 1891 }))).toBe('paladins');
        // upstairs it stays while there is a bite left, whatever the coins
        const hall = chaos(start(85, FIRST_STOP_COINS, 2585, 3289, 1), 100);
        expect(at(hall.inv('Cake', 1, { id: 1891 }))).toBe('paladins');
        expect(at(hall)).toBe('stock-up');
    });

    test("the runes' coins: to the market from the Guild upstairs, Yanille's bank and the loop's rocks", () => {
        expect([from(2595, 3088, 1), from(2613, 3092), from(2631, 3142), from(2631, 3200)]).toEqual(
            Array(4).fill('to-market'),
        );
        expect(from(2683, 3268, 1)).toBe('off-at-ardougne');
    });

    test("the tutorial's Mind runes go into the bank before the first pocket", () => {
        const runes = start(25, 0, 2683, 3271).inv('Mind rune', 40, { id: 558 });
        expect(at(runes)).toBe('bank-mind-runes');
        expect(next(marketCoins, viewOf(marketCoins, runes))).toBe('to-market');
    });

    test('at the Paladins it eats at 6 of 10 Hitpoints; with more the share falls', () => {
        expect(below(10) * 10).toBeGreaterThan(6);
        expect(below(10) * 10).toBeLessThan(7);
        expect(below(45)).toBe(0.45);
        expect([below(10, 'knights'), below(10, 'guards')]).toEqual([0.65, 0.65]);
        expect(below(45, 'knights')).toBe(0.35);
    });

    test('done at its coins with the Chaos runes for the jail', () => {
        expect(over(FIRST_STOP_COINS, JAIL_CHAOS)).toBe(true);
        expect(over(FIRST_STOP_COINS - 1, JAIL_CHAOS)).toBe(false);
        expect(over(FIRST_STOP_COINS, JAIL_CHAOS - 1)).toBe(false);
    });
});

// magread1, 2026-12-24T19-30-00: Magread2 on the same tile, in step, had the cake, and three such thefts ended the plan
// `plan-idle` with nothing left to do. The states from the click to the stall full again, 9 ticks.
describe('a theft another thief was first at', () => {
    const states = ['lost-theft', 'lost-theft-after'].flatMap(name => {
        const dec = new StateDecoder();
        const file = join(import.meta.dir, `../fixtures/${name}.ticks.ndjson.gz`);
        return readRecording(file).records.flatMap(r => (r.k === 'p' ? [dec.decode(r.d, r.x)] : []));
    });
    const first = states[0]!;

    test('is tried again, as long as the other stays', async () => {
        let clicks = 0;
        const { result } = await simulatePlan(plan, {
            timeline: [first],
            react: (a, clicked) => {
                if (a.type !== 'interactLoc') return undefined;
                clicks++;
                return s => ({ ...states.findLast(r => r.tick - first.tick <= s.tick - clicked.tick)!, tick: s.tick });
            },
            stops: [{ kind: 'ticks', ticks: 400 }],
        });
        // the 400 ticks end it, not a rail
        expect([result.status, result.code]).toEqual(['done', undefined]);
        expect(clicks).toBeGreaterThan(30);
    });
});
