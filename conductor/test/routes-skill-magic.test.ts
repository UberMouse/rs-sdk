// skill-magic's restarts and deaths: which leg a new process starts at, from what the earlier legs leave.
import { describe, expect, test } from 'bun:test';
import { FIRST_STOP_COINS, JAIL_CHAOS } from '../plans/fresh-knights';
import { GUILD_TITLE } from '../plans/lib/nature-shelf';
import guildMix from '../plans/guild-mix';
import route from '../routes/skill-magic';
import smithing from '../routes/skill-smithing';
import { type Past, viewOf } from './view';
import { type World, world } from './world';

const leg = (w: World, past: Past = {}) => route.legs.find(l => !l.until(viewOf(guildMix, w, past)))?.name;
const at = (x: number, z: number, magic: number, pack: Record<string, number> = {}, level = 0) =>
    world().player({ at: { x, z, level } }).levels({ Thieving: 93, Magic: magic }).pack(pack);
const RUNES = {
    'Staff of fire': 1,
    'Staff of air': 1,
    'Nature rune': 158,
    'Mind rune': 91,
    'Body rune': 67,
    'Death rune': 254,
    'Chaos rune': 105,
    'Law rune': 231,
    'Air rune': 1_600,
    'Fire rune': 500,
};

/** The Guild's shelf with so many of the dear runes, and the cheap ones in full. */
const seen = (dear: number) => ({
    seen: (t: string, item: string) =>
        t === GUILD_TITLE ? { count: /^(Nature|Law|Death|Blood|Chaos)/.test(item) ? dear : 3_000, ago: 5 } : undefined,
});

describe('skill-magic: where a new process begins', () => {
    test('the opening as skill-smithing has it', () => {
        expect(leg(at(2660, 3305, 1, { Coins: FIRST_STOP_COINS }))).toBe('magic-first-coins');
        expect(leg(at(2585, 3289, 1, { Coins: FIRST_STOP_COINS, 'Chaos rune': JAIL_CHAOS }, 1))).toBe('jail-to-66');
        expect(leg(at(3012, 3191, 40, { 'Chaos rune': 20 }))).toBe('jail-to-66');
    });

    test('from 66 on the runes in the pack say it: none, some with the casts begun, enough', () => {
        expect(leg(at(3012, 3191, 66))).toBe('mix-coins');
        expect(leg(at(2660, 3305, 66, { Coins: 90_000 }))).toBe('mix-coins');
        expect(leg(at(2595, 3088, 66, RUNES, 1))).toBe('mix-casts');
        expect(leg(at(3012, 3191, 80, { 'Staff of fire': 1, 'Chaos rune': 60, 'Air rune': 200 }))).toBe('mix-casts');
        expect(leg(at(3012, 3191, 80, { 'Staff of fire': 1, 'Chaos rune': 2, 'Air rune': 200 }))).toBe('mix-coins');
    });

    test('a death with the runes in the pack goes back for coins from Lumbridge; at 99 all is over', () => {
        expect(leg(at(3222, 3218, 80))).toBe('mix-coins');
        expect(leg(at(3222, 3218, 99))).toBeUndefined();
    });

    test('the shelf seen says whether the coins are there: a full one asks for less, a sold-out one for Chaos runes', () => {
        const market = at(2660, 3305, 66, { Coins: 60_000 });
        expect(leg(market, { bank: {} })).toBe('mix-coins');
        expect(leg(market, { bank: {}, shelves: seen(1_000) })).toBe('mix-runes');
        expect(leg(market, { bank: {}, shelves: seen(0) })).toBe('mix-coins');
    });

    test('no leg waits logged out, and none shares its name with the smithing route', () => {
        expect(route.legs.filter(l => l.waits !== 0)).toEqual([]);
        const others = new Set(smithing.legs.map(l => l.name));
        expect(route.legs.filter(l => others.has(l.name))).toEqual([]);
        expect(new Set(route.legs.map(l => l.name)).size).toBe(route.legs.length);
    });
});
