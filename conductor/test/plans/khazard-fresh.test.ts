// The Nature shelf's branch: what the plans of a fresh account make of the count read at the Magic Guild, and when the loop
// turns aside for more runes.
import { describe, expect, test } from 'bun:test';
import guildLook from '../../plans/guild-look';
import plan from '../../plans/khazard-fresh';
import smithing from '../../plans/khazard-smithing';
import { GUILD_TITLE, natureCoins, naturesForMagic, shortShelf } from '../../plans/lib/nature-shelf';
import { TRIP_PURSE } from '../../plans/lib/sail';
import marketCoins from '../../plans/market-coins';
import { xpForLevel } from '../../lib/xp';
import type { PlanDef } from '../../lib/plan';
import { next, paramsOf, type Past, viewOf } from '../view';
import { type World, world } from '../world';

const NATURE = { id: 561 };
const STORE = { at: { x: 2595, z: 3088, level: 1 } };
const LEVELS = { Magic: 66, Smithing: 40, Mining: 45, Thieving: 95 };
/** The count last read on the Guild's Nature line; undefined: never looked. */
const shelf = (count?: number): NonNullable<Past['shelves']> => ({
    seen: (title, item) =>
        count !== undefined && title === GUILD_TITLE && item === 'Nature rune' ? { count, ago: 10 } : undefined,
});
const anvil = (natures: number, levels: Record<string, number> = LEVELS): World => {
    const w = world()
        .player({ at: { x: 2613, z: 3081 } })
        .levels(levels)
        .skill('Magic', levels.Magic!, xpForLevel(levels.Magic!))
        .inv('Adamant pickaxe', 1, { id: 1271 })
        .inv('Hammer', 1, { id: 2347 })
        .equipment({ name: 'Staff of fire', id: 1387 });
    return natures > 0 ? w.inv('Nature rune', natures, NATURE) : w;
};
const rich = { Coins: 9_000, 'Iron bar': 5 };
const poor = { ...rich, Coins: 2_000 };
/** Coins for every rune, and this count on the shelf. */
const wealthy = (count: number): Past => ({ shelves: shelf(count), bank: { ...rich, Coins: 44_000 } });
const view = (p: PlanDef, w: World, past: Past = {}) => viewOf(p, w, { bank: rich, shelves: shelf(900), ...past });
const at = (w: World, past: Past = {}) => next(plan, view(plan, w, past));
const deadEnds = (p: PlanDef, w: World, past: Past = {}) =>
    Object.entries(p.deadEnds ?? {}).flatMap(([name, ends]) => (ends(view(p, w, past)) ? [name] : []));
/** With no rune owned and this count seen. */
const shortWith = (count: number) => shortShelf(view(plan, anvil(0), { shelves: shelf(count) }));

describe('the shelf: does it reach Magic 99', () => {
    test('from Magic 66 it takes just under 700 runes', () => {
        const n = naturesForMagic(view(plan, anvil(0)));
        expect(n).toBeGreaterThan(650);
        expect(n).toBeLessThan(700);
    });

    test("the public server's looks: 1000 and 946 reach, 152 and 0 do not", () => {
        expect([1000, 946, 152, 0].map(shortWith)).toEqual([false, false, true, true]);
    });

    test('what is owned counts, and a shelf nobody has seen is not short', () => {
        expect(shortShelf(view(plan, anvil(200), { shelves: shelf(500) }))).toBe(false);
        expect(shortShelf(view(plan, anvil(0), { shelves: shelf() }))).toBe(false);
    });

    test('the coins to earn follow the count: more for a part-sold shelf, less with runes owned', () => {
        const coins = (count: number, natures = 0) =>
            natureCoins(view(plan, anvil(natures), { shelves: shelf(count) }));
        expect(coins(1000)).toBeGreaterThan(20_000);
        expect(coins(1000)).toBeLessThan(35_000);
        expect(coins(750)).toBeGreaterThan(coins(1000) + 10_000);
        expect(coins(1000, 200)).toBeLessThan(coins(1000));
        expect(
            marketCoins.until!(view(marketCoins, anvil(0).inv('Coins', 30_000, { id: 995 }), { shelves: shelf(750) })),
        ).toBe(false);
    });

    test('at Magic 99 no shelf is short', () => {
        expect(shortShelf(view(plan, anvil(0, { ...LEVELS, Magic: 99 }), { shelves: shelf(0) }))).toBe(false);
    });
});

describe('the branch', () => {
    test('a short shelf ends the loop and the coins for it, between two loads', () => {
        const past = { shelves: shelf(152) };
        expect(deadEnds(plan, anvil(20), past)).toContain('short-shelf');
        expect(deadEnds(marketCoins, anvil(20), past)).toContain('short-shelf');
        expect(deadEnds(plan, anvil(20).inv('Iron bar', 5, { id: 2351 }), past)).not.toContain('short-shelf');
    });

    test('the runes bought before it are used first', () => {
        expect(deadEnds(plan, anvil(130), { shelves: shelf(152) })).not.toContain('short-shelf');
    });

    test('it ends them at once, whatever else there is to do', () => {
        const past = { shelves: shelf(161) };
        expect(at(anvil(20), past)).toBe('dead-end');
        const knights = anvil(30).inv('Coins', 2_000, { id: 995 }).inv('Bread', 5, { id: 2309 });
        expect(next(marketCoins, view(marketCoins, knights, past))).toBe('dead-end');
        expect(next(marketCoins, view(marketCoins, knights))).not.toBe('dead-end');
    });

    // run 2: 44,000 coins, no rune on the shelf, and up to the counter and down again until the plan gave up
    test('Smithing does not go back to a counter last seen bare, however many coins there are', () => {
        const step = (natures: number, count: number) => next(smithing, view(smithing, anvil(natures), wealthy(count)));
        expect(step(20, 0)).toBe('to-mine');
        expect(step(20, 9)).toBe('to-mine');
        expect(step(20, 10)).toBe('take-coins');
        expect(step(3, 0)).toBe('dead-end');
        expect(deadEnds(smithing, anvil(3), wealthy(0))).toContain('no-natures');
        expect(deadEnds(smithing, anvil(8), wealthy(0))).toEqual([]);
        expect(deadEnds(smithing, anvil(3).inv('Iron bar', 5, { id: 2351 }), wealthy(0))).toEqual([]);
    });

    test('for Magic the last runes alch the platebodies held before it ends', () => {
        const w = anvil(3).inv('Iron platebody', 3, { id: 1115 });
        expect(deadEnds(plan, w, { bank: poor })).toEqual([]);
        expect(deadEnds(plan, anvil(3), { bank: poor })).toContain('no-natures');
        const bare = { shelves: shelf(0), bank: poor };
        const plates = (natures: number) => anvil(natures).inv('Iron platebody', 5, { id: 1115 });
        expect(deadEnds(plan, plates(20), bare)).toEqual([]);
        expect(at(plates(20), bare)).toBe('to-mine');
        expect(deadEnds(plan, anvil(15), bare)).toContain('short-shelf');
        expect(deadEnds(plan, plates(0), bare)).toContain('short-shelf');
    });

    test('a full one ends neither', () => {
        expect(deadEnds(plan, anvil(20))).toEqual([]);
        expect(deadEnds(marketCoins, anvil(20))).toEqual([]);
    });

    test('Smithing goes on alone with any shelf', () => {
        expect(deadEnds(smithing, anvil(20), { shelves: shelf(0) })).toEqual([]);
        expect(deadEnds(smithing, anvil(0), { shelves: shelf(0), bank: poor })).toContain('no-natures');
    });
});

const over = (w: World, past: Past = {}) => guildLook.until!(view(guildLook, w, past));
describe('guild-look', () => {
    const fresh = world().player(STORE).levels(LEVELS).inv('Coins', 4_000, { id: 995 });
    const staffed = fresh.equipment({ name: 'Staff of fire', id: 1387 });
    test('goes there, buys the staff, then runes, and is over', () => {
        expect(next(guildLook, view(guildLook, anvil(0)))).toBe('to-store');
        expect(next(guildLook, view(guildLook, fresh))).toBe('staff');
        expect(next(guildLook, view(guildLook, staffed))).toBe('look');
        expect(over(staffed)).toBe(false);
        expect(over(staffed, { counted: ['looked'] })).toBe(true);
    });

    test("the runes leave the purse of the Knight's Sword's errands, and a bare shelf is over at once", () => {
        const buy = paramsOf(guildLook, 'look', view(guildLook, staffed, { shelves: shelf(1000) })).buy;
        const [{ count }] = buy as [{ count: number }];
        // 3,360 coins at 20 and 1% more a rune
        expect(count).toBeGreaterThan(95);
        expect(count).toBeLessThan(115);
        const poorer = world().player(STORE).levels(LEVELS).inv('Coins', TRIP_PURSE, { id: 995 });
        expect(over(poorer.equipment({ name: 'Staff of fire', id: 1387 }))).toBe(true);
    });

    test('no staff on the shelf is said, not waited for, and no coin goes into runes', () => {
        const past = { counted: ['asked'] };
        expect(deadEnds(guildLook, fresh, past)).toEqual(['no-staff']);
        expect(next(guildLook, view(guildLook, fresh, past))).toBeUndefined();
    });

    test('nor in the loop: the staff first', () => {
        const kitted = fresh.inv('Hammer', 1, { id: 2347 }).inv('Adamant pickaxe', 1, { id: 1271 });
        expect(at(kitted, { bank: {} })).toBe('staff');
    });
});
/** Twenty bars at the anvil. */
const bars = (level: number) => anvil(60, { ...LEVELS, Smithing: level }).inv('Iron bar', 20, { id: 2351 });

describe('khazard-fresh', () => {
    test('starts at Smithing 15 and Mining 31, not under', () => {
        const ok = Object.values(plan.requires!);
        const starts = (levels: Record<string, number>) =>
            ok.every(p => p(view(plan, anvil(40, { ...LEVELS, ...levels }))));
        expect(starts({ Smithing: 15, Mining: 31 })).toBe(true);
        expect(starts({ Mining: 30 })).toBe(false);
        expect(starts({ Smithing: 14 })).toBe(false);
    });

    test('under Smithing 33 the bars go to the bank by the anvil, from 33 they are forged', () => {
        expect(at(bars(31))).toBe('bank-bars');
        expect(at(bars(33))).toBe('smith');
    });

    test('low between two loads, with coins banked: bank, Guild, runes', () => {
        expect(at(anvil(20))).toBe('take-coins');
        const held = anvil(20).inv('Coins', 9_000, { id: 995 });
        expect(at(held, { bank: {} })).toBe('to-store');
        expect(at(held.player(STORE), { bank: {} })).toBe('top-up');
    });

    test('goes on with a load in hand, enough runes or too few coins', () => {
        expect(at(anvil(60))).toBe('to-mine');
        expect(at(anvil(20), { bank: poor })).toBe('to-mine');
        expect(at(anvil(20).inv('Iron bar', 5, { id: 2351 }))).toBe('smith');
    });

    test('platebodies are alched on the way back though the runes do not cover all of Smithing', () => {
        const plates = anvil(60).inv('Iron platebody', 5, { id: 1115 });
        expect(at(plates)).toBe('to-mine');
        expect(next(smithing, view(smithing, plates))).toBe('to-mine-dropping');
    });

    test('fewer runes than ore: as many casts as there are runes', () => {
        const rocks = anvil(3)
            .player({ at: { x: 2631, z: 3142 } })
            .inv('Iron ore', 25, { id: 440 });
        const v = view(plan, rocks, { bank: {} });
        expect(next(plan, v)).toBe('cast');
        expect(paramsOf(plan, 'cast', v).count).toBe(3);
    });

    test('a visit that brought too little is not made again at once', () => {
        const store = anvil(20).inv('Coins', 9_000, { id: 995 }).player(STORE);
        expect(at(store, { last: 'top-up' })).not.toBe('top-up');
    });
});
