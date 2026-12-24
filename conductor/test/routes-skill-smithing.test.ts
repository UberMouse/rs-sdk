// skill-smithing's own restarts: which leg a new process of it starts at, from what the earlier legs leave.
import { describe, expect, test } from 'bun:test';
import { JAIL_CHAOS, FIRST_STOP_COINS } from '../plans/fresh-knights';
import guildLook from '../plans/guild-look';
import route from '../routes/skill-smithing';
import { viewOf } from './view';
import { type World, world } from './world';

/** The first leg whose goal is unmet. */
const leg = (w: World) => route.legs.find(l => !l.until(viewOf(guildLook, w)))?.name;
const at = (x: number, z: number, coins: number, level = 0) =>
    world()
        .player({ at: { x, z, level } })
        .levels({ Thieving: 93, Magic: 1, Smithing: 1, Mining: 1 })
        .inv('Coins', coins, { id: 995 });
const chaos = (w: World) => w.inv('Chaos rune', JAIL_CHAOS, { id: 562 });

describe('skill-smithing: a restart before the first cast', () => {
    test('at Ardougne short of coins or runes: the first stop goes on', () => {
        expect(leg(at(2660, 3305, FIRST_STOP_COINS))).toBe('first-coins');
        expect(leg(chaos(at(2660, 3305, FIRST_STOP_COINS - 1)))).toBe('first-coins');
    });

    test('with both, on the way with a fare paid, or at Betty with her runes bought: the jail', () => {
        expect(leg(chaos(at(2585, 3289, FIRST_STOP_COINS, 1)))).toBe('magic-66');
        expect(leg(chaos(at(2772, 3228, FIRST_STOP_COINS - 30)))).toBe('magic-66');
        expect(leg(chaos(at(3011, 3200, 8_680)))).toBe('magic-66');
        const back = chaos(at(2650, 3308, 8_600)).inv('Air rune', 386, { id: 556 });
        expect(leg(back)).toBe('magic-66');
    });

    test('no leg may wait for a shelf logged out', () => {
        expect(route.legs.filter(l => l.waits !== 0)).toEqual([]);
    });
});
