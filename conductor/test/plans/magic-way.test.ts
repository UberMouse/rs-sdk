// The way from Magic 66 to 99 (routes/skill-magic.ts): what the shelf seen makes of coins, purchase and casts, and which phase comes
// next from every place on the way, as after a death or a restart there.
import { describe, expect, test } from 'bun:test';
import { GUILD_RUNES, heldCasts, magicMix, RUNES, type Counts } from '../../plans/lib/magic-mix';
import { loaded, purchase, stocked } from '../../plans/lib/magic-way';
import { GUILD_TITLE } from '../../plans/lib/nature-shelf';
import guildMix from '../../plans/guild-mix';
import runeCoins from '../../plans/rune-coins';
import runesTo99 from '../../plans/runes-to-99';
import { MAX_XP } from '../../lib/xp';
import { next, type Past, viewOf } from '../view';
import { type World, world } from '../world';

const FULL: Counts = Object.fromEntries(RUNES.map(r => [r, GUILD_RUNES[r][0]]));
const BARE: Counts = { ...FULL, 'Nature rune': 117, 'Law rune': 290, 'Blood rune': 350 };
const GONE: Counts = { ...FULL, 'Nature rune': 0, 'Law rune': 0, 'Blood rune': 0, 'Death rune': 0, 'Chaos rune': 0 };
const seen = (counts: Counts, staffs = 2): NonNullable<Past['shelves']> => ({
    seen: (title, item) =>
        title === GUILD_TITLE ? { count: counts[item as keyof Counts] ?? staffs, ago: 10 } : undefined,
});
const STORE = { x: 2595, z: 3088, level: 1 };
const MARKET = { x: 2660, z: 3305, level: 0 };
const JAIL = { x: 3012, z: 3191, level: 0 };
const at = (where: { x: number; z: number; level: number }, pack: Record<string, number> = {}, magic = 66): World =>
    world().player({ at: where }).levels({ Magic: magic, Thieving: 93 }).pack(pack);
const REST = MAX_XP - 100_775;
const mixOf = (shelf: Counts, more: object = {}) =>
    magicMix({ xp: 100_775, held: {}, shelf, owned: [], sold: ['Staff of fire', 'Staff of air'], ...more });
/** Runes and staffs of the whole mix, as the counter gives them. */
const load = (shelf: Counts) => {
    const { buy, staffs } = mixOf(shelf);
    return { ...buy, ...Object.fromEntries(staffs.map(s => [s, 1])), 'Law rune': (buy['Law rune'] ?? 0) + 1 };
};

describe('the mix', () => {
    test('never more than the shelf holds, and what is held is not bought again', () => {
        const { buy } = mixOf(BARE);
        for (const r of RUNES) expect(buy[r] ?? 0).toBeLessThanOrEqual(BARE[r]!);
        expect(mixOf(BARE, { held: { 'Nature rune': 400 } }).coins).toBeLessThan(mixOf(BARE).coins);
    });

    test('with everything dear gone it says so; the Paladins make it up', () => {
        expect(mixOf({ ...GONE, 'Mind rune': 0, 'Air rune': 0 }).enough).toBe(false);
        const stolen = mixOf(GONE, { paladins: true });
        expect([stolen.enough, stolen.steal > 0]).toEqual([true, true]);
    });

    test('what is bought is what the casts reach: the plan of the casts makes the same XP of it', () => {
        for (const shelf of [FULL, BARE, { ...BARE, 'Death rune': 566 }]) {
            const { buy, staffs } = mixOf(shelf);
            expect(heldCasts(buy, staffs).xp).toBeGreaterThanOrEqual(REST);
        }
    });
});

describe('coins', () => {
    test('runes that take it to 99 end the plan, as at the jail after a restart', () => {
        expect(runeCoins.until!(viewOf(runeCoins, at(JAIL, load(BARE))))).toBe(true);
        const few = { ...load(BARE), 'Law rune': 270 };
        expect(runeCoins.until!(viewOf(runeCoins, at(JAIL, few)))).toBe(true);
        expect(runeCoins.until!(viewOf(runeCoins, at(MARKET, few)))).toBe(false);
        expect(runeCoins.until!(viewOf(runeCoins, at(JAIL)))).toBe(false);
    });
});

const buying = (w: World, past: Past = {}) => viewOf(guildMix, w, { shelves: seen(BARE), ...past });
const buyNext = (w: World, past: Past = {}) => next(guildMix, buying(w, past));
const RICH = { Coins: 150_000 };

const coinsAt = (w: World, past: Past = {}) => viewOf(runeCoins, w, { shelves: seen(BARE), bank: {}, ...past });
const coinsNext = (coins: number, past: Past = {}) =>
    next(runeCoins, coinsAt(at(MARKET, { Coins: coins, Cake: 3 }), past));
const coinsOver = (coins: number) => runeCoins.until!(coinsAt(at(STORE, { Coins: coins })));

describe('rune-coins', () => {
    test('a purse worth a death is banked between two trips to the stall', () => {
        expect(coinsNext(60_000, { bank: {} })).toBe('bank-coins');
    });
    test('from where Camelot Teleport lands it walks to the market, coins or none', () => {
        for (const coins of [0, 9_000])
            expect(next(runeCoins, coinsAt(at({ x: 2757, z: 3478, level: 0 }, { Coins: coins })))).toBe('to-market');
    });
    test('a death with all the coins banked: pocket money and the ships first', () => {
        const bank = { Coins: 200_000 };
        const lumbridge = (coins: number) => coinsAt(at({ x: 3222, z: 3218, level: 0 }, { Coins: coins }), { bank });
        expect(next(runeCoins, lumbridge(0))).toBe('men');
        expect(runeCoins.until!(lumbridge(0))).toBe(false);
        expect(next(runeCoins, lumbridge(70))).toBe('sail-musa');
        expect(runeCoins.until!(coinsAt(at(MARKET), { bank }))).toBe(true);
    });
    test('begun again in the store with coins enough it is over, with too few it goes on', () => {
        expect([coinsOver(140_000), coinsOver(9_000)]).toEqual([true, false]);
    });
});

describe('guild-mix', () => {
    test('all the coins are banked before the way to the Guild, and those in the bank taken there', () => {
        expect(buyNext(at(MARKET, RICH), { bank: {} })).toBe('bank-coins');
        expect(buyNext(at(MARKET), { bank: RICH })).toBe('take');
    });
    test('a shelf with nothing on it is looked at again a few times, then it ends short-coins', () => {
        const bare = seen(Object.fromEntries(RUNES.map(r => [r, 0])), 0);
        const by = (past: Past) => buying(at(STORE, RICH), { bank: {}, shelves: bare, ...past });
        expect(next(guildMix, by({ counted: ['looked'] }))).toBe('refill');
        expect(next(guildMix, by({ counted: { looked: 1, waited: 1 }, last: 'refill' }))).toBe('look');
        expect(guildMix.deadEnds!['short-coins']!(by({ counted: { looked: 9, waited: 9 } }))).toBe(true);
    });
    test('back in Lumbridge after a death it walks nowhere: the next round begins with the coins', () => {
        const dead = buying(at({ x: 3221, z: 3220, level: 0 }), { bank: { Coins: 0 } });
        expect(next(guildMix, dead)).toBeUndefined();
        expect(guildMix.deadEnds!['short-coins']!(dead)).toBe(true);
    });
    test('stocked ends it; too few coins end it short-coins, but only after buying what they pay for', () => {
        expect(guildMix.until!(buying(at(STORE, load(BARE))))).toBe(true);
        // to the last XP: enough on the way, not at the counter, where the rolls' luck is bought as well
        const { xp } = heldCasts(load(BARE), ['Staff of fire', 'Staff of air']);
        const exact = (where: typeof STORE) => at(where, load(BARE)).skill('Magic', 66, MAX_XP - xp);
        expect(guildMix.until!(buying(exact(STORE)))).toBe(false);
        expect(guildMix.until!(buying(exact(JAIL)))).toBe(true);
        const poor = at(STORE, { Coins: 8_000 });
        const short = guildMix.deadEnds!['short-coins']!;
        expect(short(buying(poor, { bank: {}, counted: ['looked'] }))).toBe(false);
        expect(short(buying(poor, { bank: {}, counted: { looked: 1, bought: 1 } }))).toBe(true);
        expect(purchase(buying(at(STORE, RICH), { bank: {} })).short).toBe(false);
    });
});

const castNext = (w: World) => next(runesTo99, viewOf(runesTo99, w));

describe('runes-to-99', () => {
    test('one Law rune left by a death is no jump to Camelot; the few that reach 99 are cast', () => {
        const left = at({ x: 3221, z: 3220, level: 0 }, { 'Staff of air': 1, 'Law rune': 1 }, 80);
        expect(castNext(left)).toBeUndefined();
        expect(runesTo99.deadEnds!['no-casts']!(viewOf(runesTo99, left))).toBe(true);
        expect(castNext(left.skill('Magic', 98, MAX_XP - 1_000))).toBe('wear-air-first');
    });
    test('out of everything it ends no-casts, and is not loaded', () => {
        const v = viewOf(runesTo99, at(JAIL, {}, 90));
        expect(runesTo99.deadEnds!['no-casts']!(v)).toBe(true);
        expect([loaded(v), stocked(v)]).toEqual([false, false]);
    });
});
