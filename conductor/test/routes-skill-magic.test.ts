// skill-magic's restarts and deaths: which leg a new process starts at, from what the earlier legs leave.
import { describe, expect, test } from 'bun:test';
import { FIRST_STOP_COINS, JAIL_CHAOS } from '../plans/fresh-knights';
import { GUILD_TITLE } from '../plans/lib/nature-shelf';
import guildMix from '../plans/guild-mix';
import firstCoins from '../plans/fresh-knights';
import jailMagic from '../plans/jail-magic';
import moreChaos from '../plans/more-chaos';
import runeCoins from '../plans/rune-coins';
import runesTo99 from '../plans/runes-to-99';
import type { PlanDef } from '../lib/plan';
import route from '../routes/skill-magic';
import smithing from '../routes/skill-smithing';
import { next, type Past, viewOf } from './view';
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

    test('with the casts begun a few runes at the counter are not enough, on the way to the jail they are', () => {
        const few = { 'Staff of fire': 1, 'Staff of air': 1, 'Law rune': 5, 'Chaos rune': 30, 'Air rune': 400 };
        const past = { bank: {}, shelves: seen(600) };
        expect(leg(at(2595, 3088, 80, { ...few, Coins: 40_000 }, 1), past)).toMatch(/^mix-(coins|runes)$/);
        expect(leg(at(2757, 3478, 80, few), past)).toBe('mix-casts');
    });

    test('the last leg reaches 99 or fails: no dead end lets the route end complete short of it', () => {
        const last = route.legs.at(-1)!;
        expect(last.deadEnds).toBeUndefined();
        expect(last.until(viewOf(guildMix, at(3012, 3191, 98)))).toBe(false);
        expect(last.until(viewOf(guildMix, at(3012, 3191, 99)))).toBe(true);
    });

    test('no leg waits logged out, and none shares its name with the smithing route', () => {
        expect(route.legs.filter(l => l.waits !== 0)).toEqual([]);
        const others = new Set(smithing.legs.map(l => l.name));
        expect(route.legs.filter(l => others.has(l.name))).toEqual([]);
        expect(new Set(route.legs.map(l => l.name)).size).toBe(route.legs.length);
    });
});

const PLANS: Record<string, PlanDef> = {
    'fresh-knights': firstCoins,
    'jail-magic': jailMagic,
    'more-chaos': moreChaos,
    'rune-coins': runeCoins,
    'guild-mix': guildMix,
    'runes-to-99': runesTo99,
};
/** Every place the route comes through, decks, stairs and landings, and where a death puts it. */
const PLACES: Record<string, [number, number, number?]> = {
    lumbridge: [3222, 3218],
    'the road to Port Sarim': [3105, 3255],
    'the quay of Port Sarim': [3028, 3217],
    'the deck at Port Sarim': [3032, 3217, 1],
    'the deck at Musa Point': [2956, 3143, 1],
    'Musa Point': [2954, 3147],
    'the middle of Karamja': [2850, 3190],
    Brimhaven: [2772, 3228],
    'the deck at Brimhaven': [2775, 3234, 1],
    'the deck at Ardougne': [2683, 3268, 1],
    'the quay of Ardougne': [2683, 3271],
    'the market': [2660, 3305],
    'the castle': [2585, 3289, 1],
    'the bank of Ardougne': [2655, 3283],
    'the road to Yanille': [2631, 3142],
    'the bank of Yanille': [2613, 3092],
    'the Guild': [2595, 3088],
    'the store': [2595, 3088, 1],
    Camelot: [2757, 3478],
    Falador: [2965, 3378],
    'the road to the jail': [3007, 3300],
    'the jail': [3012, 3191],
};
const PACKS: Record<string, Record<string, number>> = {
    nothing: {},
    'a few coins': { Coins: 70 },
    'half the coins': { Coins: 45_000 },
    'all the coins': { Coins: 140_000 },
    'what a death leaves': { 'Staff of fire': 1, 'Staff of air': 1, 'Law rune': 1 },
    'half the runes': { ...RUNES, 'Law rune': 60, 'Death rune': 40, 'Chaos rune': 20, Coins: 9_000 },
    runes: { ...RUNES, Coins: 200 },
    'the last runes': { 'Staff of fire': 1, 'Staff of air': 1, 'Chaos rune': 30, 'Air rune': 90 },
};

describe('skill-magic: from every place, with every pack, there is something to do', () => {
    for (const [magic, dear, coins] of [
        [66, 0, 0],
        [66, 300, 60_000],
        [80, 300, 0],
        [98, 1_000, 200_000],
    ] as const)
        test(`Magic ${magic}, ${dear} of each dear rune on the shelf, ${coins} coins banked`, () => {
            const stuck: string[] = [];
            for (const [place, [x, z, level]] of Object.entries(PLACES))
                for (const [packed, pack] of Object.entries(PACKS)) {
                    const w = at(x, z, magic, pack, level);
                    const past = { bank: { Coins: coins }, shelves: seen(dear) };
                    // the leg a new process begins with, and the casts, which a death goes back to
                    const first = route.legs.find(l => !l.until(viewOf(guildMix, w, past)))!;
                    for (const { plan } of [first, route.legs.find(l => l.name === 'mix-casts')!]) {
                        const def = PLANS[plan!]!;
                        const v = viewOf(def, w, past);
                        const over = def.until!(v) || Object.values(def.deadEnds ?? {}).some(end => end(v));
                        // no walk leads off a deck
                        const todo = next(def, v);
                        const walks =
                            place.startsWith('the deck') && !/^(off-|to-falador|teleports|alch|wear-)/.test(todo ?? '');
                        if (!over && (todo === undefined || walks)) stuck.push(`${plan} at ${place} with ${packed}`);
                    }
                }
            expect(stuck).toEqual([]);
        });
});
