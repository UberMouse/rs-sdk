// furnace-looks: when it leaves the furnace for a look at the Nature shelf, and when it hands over to the loop.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/furnace-looks';
import loop from '../../plans/khazard-smithing';
import route from '../../routes/skill-smithing';
import { next, type Past, viewOf } from '../view';
import { type World, world } from '../world';

const rocks = (): World =>
    world()
        .player({ at: { x: 2604, z: 3235 } })
        .levels({ Smithing: 87, Mining: 60, Magic: 70 })
        .equipment({ name: 'Adamant pickaxe', id: 1271 });
const bank = { 'Iron bar': 100, Coins: 20_000, 'Adamant pickaxe': 0, 'Nature rune': 0, Hammer: 1 };
const at = (w: World, past: Past = {}) => next(plan, viewOf(plan, w, { bank, ...past }));
/** Whether it hands over with that many runes. */
const ends = (natures: number) =>
    plan.deadEnds!.natures!(viewOf(plan, rocks(), { bank: { ...bank, 'Nature rune': natures } }));
/** The pickaxe in the pack, not worn. */
const packed = (attack: number) =>
    world()
        .player({ at: { x: 2604, z: 3235 } })
        .levels({ Smithing: 87, Mining: 60, Magic: 70, Attack: attack })
        .inv('Adamant pickaxe', 1, { id: 1271 });

const bought = (n: number) => rocks().inv('Nature rune', n, { id: 561 });
describe('furnace-looks', () => {
    test('a look every hundred bars, on the coins in the bank', () => {
        expect(at(rocks())).toBe('look-coins');
        expect(at(rocks(), { bank: { ...bank, 'Iron bar': 99 } })).toBe('mine');
        expect(at(rocks(), { counted: ['furnace-look'] })).toBe('mine');
        expect(at(rocks(), { bank: { ...bank, 'Iron bar': 200 }, counted: ['furnace-look'] })).toBe('look-coins');
    });

    test('with the coins held to the Guild, and one purchase there', () => {
        const held = rocks().inv('Coins', 20_000, { id: 995 });
        expect(at(held, { bank: { ...bank, Coins: 0 } })).toBe('to-store');
        expect(at(held.player({ at: { x: 2595, z: 3088, level: 1 } }), { bank: { ...bank, Coins: 0 } })).toBe('look');
    });

    test('never with ore in hand, nor without the coins for three loads', () => {
        expect(at(rocks().inv('Iron ore', 5, { id: 440 }))).toBe('mine');
        expect(at(rocks(), { bank: { ...bank, Coins: 5_000 } })).toBe('mine');
    });

    test('at Attack 1 the pickaxe stays in the pack and a load is 27 ore', () => {
        const past = { bank: { ...bank, 'Iron bar': 0 } };
        expect(at(packed(40), past)).toBe('wield-pickaxe');
        expect(at(packed(1), past)).toBe('mine');
        expect(at(packed(1).inv('Iron ore', 27, { id: 440 }), past)).toBe('to-furnace');
    });

    test('three loads of runes hand over to the loop; fewer do not', () => {
        expect(ends(74)).toBe(false);
        expect(ends(75)).toBe(true);
    });

    test('75 bought: no phase of the furnace is left, the plan ends, and the loop plays', () => {
        expect(at(bought(74))).toBeDefined();
        expect(at(bought(75))).toBeUndefined();
        expect(route.legs.find(l => l.name === 'smithing-furnace')!.deadEnds).toContain('natures');
        const kit = bought(75).inv('Hammer', 1, { id: 2347 }).equipment({ name: 'Staff of fire', id: 1387 });
        expect(next(loop, viewOf(loop, kit, { bank }))).toBeDefined();
        expect(loop.deadEnds!['no-natures']!(viewOf(loop, kit, { bank }))).toBe(false);
    });
});
