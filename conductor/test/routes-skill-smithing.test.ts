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

const until = (name: string, w: World) =>
    route.legs.find(l => l.name === name)!.until(viewOf(guildLook, w, { bank: {} }));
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

    test('back in the east only off the ship', () => {
        expect(until('back-east', at(3031, 3217, 100, 1))).toBe(false);
        expect(until('back-east', at(3029, 3217, 100))).toBe(true);
    });

    test("5,000 coins are not yet the runes' coins", () => {
        expect(until('nature-coins', at(2660, 3305, 5_000))).toBe(false);
        expect(until('nature-coins', at(2660, 3305, 60_000))).toBe(true);
        expect(until('nature-coins', at(2595, 3088, 100, 1).inv('Nature rune', 600, { id: 561 }))).toBe(true);
    });

    test('every shell burnt: a trip for more, then the pie again', () => {
        const burnt = at(3039, 3366, 300);
        expect(until('more-shells', burnt)).toBe(false);
        expect(until('more-shells', burnt.inv('Pie shell', 1, { id: 2315 }))).toBe(true);
        expect(until('more-shells', burnt.inv('Redberry pie', 1, { id: 2325 }))).toBe(true);
    });

    test('a death in the first stop is played on from Lumbridge, a few times', () => {
        expect(route.legs.find(l => l.name === 'first-coins')!.restartsOnDeath).toBe(3);
        const lumbridge = at(3222, 3218, 0);
        expect(leg(lumbridge)).toBe('first-coins');
        expect(leg(lumbridge.inv('Chaos rune', 3, { id: 562 }))).toBe('first-coins');
    });

    test('no leg may wait for a shelf logged out', () => {
        expect(route.legs.filter(l => l.waits !== 0)).toEqual([]);
    });
});
