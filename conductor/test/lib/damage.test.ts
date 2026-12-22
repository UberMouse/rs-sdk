import { describe, expect, test } from 'bun:test';
import { type GearSet, kill, npc, simulate, slayerBlock, swingOf, taskChances } from '../../lib/damage';
import { xpForLevel } from '../../lib/xp';

const set = (more: Partial<GearSet> = {}): GearSet => ({
    name: 'test',
    weapon: 'Dragon longsword',
    style: 'aggressive',
    type: 'slash',
    worn: [],
    boosts: { attack: 99, strength: 99, ranged: 99, attackPrayer: 100, strengthPrayer: 115 },
    ...more,
});
const hound = npc('hellhound');
/** The attack delay of a Magic shortbow in a style. */
const bow = (style: 'rapid' | 'accurate') =>
    swingOf(set({ weapon: 'Magic shortbow', worn: ['Rune arrow'], style, type: 'ranged' }), hound).rate;
/** A repeatable 0..1 source. */
const dice = (seed = 7) => {
    let n = seed;
    return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 2 ** 32;
};

describe('swingOf', () => {
    test('max hit is trunc((effective x (bonus + 64) + 320) / 640)', () => {
        // Strength 99 x 1.15 = 113, + 8 + 3 aggressive = 124; the longsword is +71
        expect(swingOf(set(), hound).max).toBe(Math.trunc((124 * (71 + 64) + 320) / 640));
        expect(swingOf(set(), hound).rate).toBe(5);
    });

    test('worn Strength raises the max, Attack boosts only the hit chance', () => {
        const plain = swingOf(set(), hound);
        expect(swingOf(set({ worn: ['Amulet of strength'] }), hound).max).toBeGreaterThan(plain.max);
        const sharp = swingOf(set({ boosts: { ...set().boosts, attackPrayer: 115 } }), hound);
        expect(sharp.max).toBe(plain.max);
        expect(sharp.hit).toBeGreaterThan(plain.hit);
    });

    test('rapid takes a tick off a bow', () => {
        expect(bow('accurate') - bow('rapid')).toBe(1);
    });
});

describe('kill', () => {
    test('agrees with the fights played out, with and without a special', () => {
        for (const s of [set(), set({ special: 'Dragon dagger' })]) {
            const played = simulate(s, hound, 20_000, undefined, dice());
            expect(Math.abs(kill(s, hound).ticks / played - 1)).toBeLessThan(0.02);
        }
    });

    test('a special shortens a kill, missed swings and a slow next target lengthen it', () => {
        const plain = kill(set(), hound).ticks;
        expect(kill(set({ special: 'Dragon dagger' }), hound).ticks).toBeLessThan(plain);
        expect(kill(set(), hound, { switchTicks: 0, missShare: 0.1 }).ticks).toBeGreaterThan(plain);
        // the weapon is not ready before its own delay, so a switch within it is free
        expect(kill(set(), hound, { switchTicks: 5, missShare: 0 }).ticks).toBe(plain);
        expect(kill(set(), hound, { switchTicks: 8, missShare: 0 }).ticks).toBeCloseTo(plain + 3);
    });
});

test('poison shortens the fights played out', () => {
    const dagger = set({ weapon: 'Dragon dagger', type: 'stab' });
    const plain = simulate(dagger, hound, 20_000, undefined, dice());
    expect(simulate({ ...dagger, poison: true }, hound, 20_000, undefined, dice())).toBeLessThan(plain);
});

describe('the Slayer block', () => {
    test('task chances add up to 1 and leave out what the level does not open', () => {
        const chances = taskChances(50);
        expect([...chances.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(1);
        expect(chances.has('bloodveld')).toBe(true);
        expect(chances.has('jellies')).toBe(false);
    });

    test('shares out exactly the XP between the levels, at 10 a hitpoint', () => {
        const block = slayerBlock(set(), { switchTicks: 0, missShare: 0 }, { from: 60, to: 70 });
        const xp = [...block.byTask.values()].reduce((n, r) => n + r.xp, 0);
        expect(xp).toBeCloseTo(xpForLevel(70) - xpForLevel(60), 0);
        expect(block.fight * block.xpPerTick).toBeCloseTo(xp, 0);
        expect(block.byTask.get('hellhounds')!.xpPerTick).toBeCloseTo(10 * kill(set(), hound).perTick);
    });
});
