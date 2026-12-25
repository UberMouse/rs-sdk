// The way from Magic 66 to 99 (routes/skill-magic.ts): what the shelf seen makes of coins, purchase and casts, and which phase comes
// next from every place on the way, as after a death or a restart there.
import { describe, expect, test } from 'bun:test';
import { GUILD_RUNES, heldCasts, magicMix, RUNES, type Counts } from '../../plans/lib/magic-mix';
import { coinsWanted, loaded, purchase, stocked } from '../../plans/lib/magic-way';
import { GUILD_TITLE } from '../../plans/lib/nature-shelf';
import guildMix from '../../plans/guild-mix';
import runeCoins from '../../plans/rune-coins';
import runesTo99 from '../../plans/runes-to-99';
import { MAX_XP } from '../../lib/xp';
import { next, type Past, paramsOf, viewOf } from '../view';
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
    test('a full shelf is teleports and alchs; a barer one costs more ticks and coins', () => {
        const [full, bare] = [mixOf(FULL), mixOf(BARE)];
        expect([full.enough, full.casts, bare.enough]).toEqual([true, 0, true]);
        expect(full.xp).toBeGreaterThanOrEqual(REST);
        expect(bare.casts).toBeGreaterThan(100);
        expect(bare.ticks).toBeGreaterThan(full.ticks);
        expect(bare.play).toBeLessThan(bare.ticks);
    });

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

const wanted = (shelves?: NonNullable<Past['shelves']>, bank: Record<string, number> = {}) =>
    coinsWanted(viewOf(runeCoins, at(MARKET), { shelves, bank }));

describe('coins', () => {
    test('by the shelf seen, those in the bank counted', () => {
        expect(wanted(seen(FULL))).toBeGreaterThan(mixOf(FULL).coins);
        expect(wanted(seen(BARE))).toBeGreaterThan(wanted(seen(FULL)));
        expect(wanted(seen(BARE), { Coins: 10_000 })).toBe(wanted(seen(BARE)) - 10_000);
        expect(wanted()).toBeGreaterThan(wanted(seen(FULL)));
    });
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
const buyWith = (coins: number) => purchase(buying(at(STORE, { Coins: coins }), { bank: {} }));
const RICH = { Coins: 150_000 };

const coinsAt = (w: World, past: Past = {}) => viewOf(runeCoins, w, { shelves: seen(BARE), bank: {}, ...past });
const coinsNext = (coins: number, past: Past = {}) =>
    next(runeCoins, coinsAt(at(MARKET, { Coins: coins, Cake: 3 }), past));
const coinsOver = (coins: number) => runeCoins.until!(coinsAt(at(STORE, { Coins: coins })));

describe('rune-coins', () => {
    test('the coins go into the bank between two trips to the stall, not the last of them', () => {
        expect(coinsNext(19_000, { bank: {} })).not.toBe('bank-coins');
        expect(coinsNext(20_000, { bank: {} })).toBe('bank-coins');
        expect(coinsNext(20_000, { bank: { Coins: 200_000 } })).not.toBe('bank-coins');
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
    test('coins into the bank at Ardougne, out again beside the Guild, up, a look, the runes', () => {
        expect(buyNext(at(MARKET, RICH), { bank: {} })).toBe('bank-coins');
        expect(buyNext(at(MARKET), { bank: RICH })).toBe('take');
        expect(buyNext(at(MARKET))).toBe('take');
        expect(buyNext(at({ x: 2612, z: 3092, level: 0 }, RICH), { bank: {} })).toBe('to-store');
        expect(buyNext(at(STORE, RICH), { bank: {} })).toBe('look');
        expect(buyNext(at(STORE, RICH), { bank: {}, counted: ['looked'] })).toBe('runes');
    });
    test('the dear ones first, no line over what the counter sells at once', () => {
        const { buy } = paramsOf(guildMix, 'runes', buying(at(STORE, RICH), { bank: {}, counted: ['looked'] })) as {
            buy: { item: string; count: number }[];
        };
        const runes = buy.filter(b => b.item.endsWith(' rune'));
        // the way to the jail before all
        expect(runes.map(b => b.item).slice(0, 4)).toEqual(['Law rune', 'Water rune', 'Air rune', 'Nature rune']);
        expect(Math.max(...buy.map(b => b.count))).toBeLessThanOrEqual(200);
        expect(buy.some(b => b.item === 'Law rune')).toBe(true);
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
    test('coins to spare buy less casting; a few too little buy more of it, not a way back', () => {
        const { coins, play } = mixOf(BARE);
        expect(buyWith(coins * 3).mix.play).toBeLessThan(play);
        const less = buyWith(Math.round(coins * 0.95));
        expect([less.short, less.mix.coins <= coins * 0.95]).toEqual([false, true]);
    });
});

const castNext = (w: World) => next(runesTo99, viewOf(runesTo99, w));

describe('runes-to-99', () => {
    const CAMELOT = { x: 2757, z: 3478, level: 0 };
    const pack = { 'Staff of air': 1, 'Staff of fire': 1, 'Chaos rune': 100, 'Fire rune': 500, 'Law rune': 9 };
    test('teleports first with the Staff of air, then Falador, the jail, the Staff of fire, the casts', () => {
        expect(castNext(at(STORE, pack))).toBe('wear-air-first');
        const airy = (n: number, where = CAMELOT) =>
            at(where, { ...pack, 'Staff of air': 0, 'Law rune': n, 'Water rune': 50, 'Air rune': 400 }).equipment({
                name: 'Staff of air',
                id: 1381,
            });
        expect(castNext(airy(9))).toBe('teleports');
        expect(Number(paramsOf(runesTo99, 'teleports', viewOf(runesTo99, airy(9))).casts)).toBe(8);
        expect(castNext(airy(1))).toBe('to-falador');
        expect(castNext(airy(0))).toBe('to-harbour');
        expect(castNext(airy(0, { x: 2965, z: 3378, level: 0 }))).toBe('to-jail');
        expect(castNext(airy(0, { x: 3032, z: 3217, level: 1 }))).toBe('off-at-sarim');
        expect(castNext(airy(0, JAIL))).toBe('wear-fire');
    });
    test('alchs without spells are cast where it stands', () => {
        const w = at(STORE, { 'Nature rune': 20, 'Mind rune': 20 }).equipment({ name: 'Staff of fire', id: 1387 });
        expect(castNext(w)).toBe('alch');
        expect(paramsOf(runesTo99, 'alch', viewOf(runesTo99, w))).toMatchObject({ runes: true });
    });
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
