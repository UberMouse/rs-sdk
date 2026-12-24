// khazard-fresh: when the loop turns aside to the Magic Guild for Nature runes, and when it goes on.
import { describe, expect, test } from 'bun:test';
import plan, { naturesLeft } from '../../plans/khazard-fresh';
import { xpForLevel } from '../../lib/xp';
import { next, type Past, viewOf } from '../view';
import { type World, world } from '../world';

const NATURE = { id: 561 };
const anvil = (natures: number): World => {
    const w = world()
        .player({ at: { x: 2613, z: 3081 } })
        .levels({ Magic: 80, Smithing: 87, Mining: 60 })
        .inv('Adamant pickaxe', 1, { id: 1271 })
        .inv('Hammer', 1, { id: 2347 })
        .equipment({ name: 'Staff of fire', id: 1387 });
    return natures > 0 ? w.inv('Nature rune', natures, NATURE) : w;
};
const rich = { Coins: 9_000, 'Iron bar': 5 };
const at = (w: World, past: Past = { bank: rich }) => next(plan, viewOf(plan, w, past));
/** Whether it starts at this Mining level. */
const ok = (mining: number) =>
    Object.values(plan.requires!).every(p => p(viewOf(plan, anvil(40).skill('Mining', mining), { bank: rich })));

describe('khazard-fresh', () => {
    test('starts at Mining 31, not under', () => {
        expect(ok(31)).toBe(true);
        expect(ok(30)).toBe(false);
    });

    test('every cast and every alch to both 99s is counted', () => {
        const v = viewOf(plan, anvil(0).skill('Magic', 66, xpForLevel(66)), { bank: {} });
        expect(naturesLeft(v)).toBeGreaterThanOrEqual(Math.ceil((998_458 - 100_775) / 1325));
        expect(naturesLeft(viewOf(plan, anvil(0).levels({ Magic: 99, Smithing: 99 })))).toBe(0);
    });

    test('low between two loads, with coins banked: bank, Guild, runes', () => {
        expect(at(anvil(20))).toBe('take-coins');
        const held = anvil(20).inv('Coins', 9_000, { id: 995 });
        expect(at(held, { bank: {} })).toBe('to-store');
        expect(at(held.player({ at: { x: 2595, z: 3088, level: 1 } }), { bank: {} })).toBe('top-up');
    });

    test('goes on with a load in hand, enough runes or too few coins', () => {
        expect(at(anvil(60))).toBe('to-mine');
        expect(at(anvil(20), { bank: { ...rich, Coins: 2_000 } })).toBe('to-mine');
        expect(at(anvil(20).inv('Iron bar', 5, { id: 2351 }))).toBe('smith');
    });

    test('a visit that brought too little is not made again at once', () => {
        const store = anvil(20)
            .inv('Coins', 9_000, { id: 995 })
            .player({ at: { x: 2595, z: 3088, level: 1 } });
        expect(at(store, { bank: rich, last: 'top-up' })).not.toBe('top-up');
    });
});
