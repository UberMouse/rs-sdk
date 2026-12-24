// The superheat plans at the Varrock anvils: which phase runs for a state, and when each ends.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import east from '../../plans/superheat-banked';
import west from '../../plans/superheat-banked-west';
import { next, open, viewOf } from '../view';
import { world } from '../world';

interface Opts {
    inv?: Record<string, number>;
    bank?: Record<string, number>;
    levels?: Record<string, number>;
    at?: { x: number; z: number };
}
const anvil = { x: 3187, z: 3424 };
const bankSpot = { x: 3187, z: 3436 };
const view = ({ inv = {}, bank, levels = {}, at = bankSpot }: Opts): PlanView =>
    viewOf(west, world().player({ at }).levels(levels, 70).pack(inv), { bank });

describe('superheat-banked-west', () => {
    const ore = { 'Iron ore': 25, 'Nature rune': 30, Hammer: 1 };
    test('with ore and natures it casts', () => {
        expect(next(west, view({ inv: ore }))).toBe('cast');
    });
    test('ore held while the natures are banked goes to the bank, unless there are none to take', () => {
        const held = { 'Iron ore': 10, Hammer: 1 };
        expect(next(west, view({ inv: held, bank: { 'Nature rune': 30 }, at: bankSpot }))).toBe('bank');
        expect(next(west, view({ inv: held, at: bankSpot }))).toBe('bank');
        expect(next(east, view({ inv: held, bank: { 'Nature rune': 30 }, at: bankSpot }))).toBe('bank');
        expect(next(west, view({ inv: held, bank: { 'Nature rune': 0 }, at: bankSpot }))).toBeUndefined();
    });
    test('with five bars it walks to the anvil, then smiths there', () => {
        const bars = { 'Iron bar': 25, Hammer: 1, 'Nature rune': 5 };
        expect(next(west, view({ inv: bars, at: bankSpot }))).toBe('to-anvil');
        expect(next(west, view({ inv: bars, at: anvil }))).toBe('smith');
    });
    test('with the bars made it banks; with no hammer it does not smith', () => {
        expect(next(west, view({ inv: { Hammer: 1, 'Nature rune': 5 }, at: anvil }))).toBe('bank');
        expect(next(west, view({ inv: { 'Iron bar': 25, 'Nature rune': 5 }, at: anvil }))).not.toBe('smith');
    });
    test('at Smithing 99 it keeps casting, never forges, and banks the bars', () => {
        const v = view({ inv: ore, levels: { Smithing: 99, Magic: 80 } });
        expect(next(west, v)).toBe('cast');
        const bars = view({ inv: { 'Iron bar': 25, Hammer: 1 }, levels: { Smithing: 99 }, at: anvil });
        expect(open(west, bars)).not.toContain('smith');
        expect(open(west, bars)).not.toContain('to-anvil');
        expect(next(west, bars)).toBe('bank');
    });
    test('it ends at Magic and Smithing 99 together', () => {
        expect(west.until!(view({ levels: { Magic: 99, Smithing: 98 } }))).toBe(false);
        expect(west.until!(view({ levels: { Magic: 98, Smithing: 99 } }))).toBe(false);
        expect(west.until!(view({ levels: { Magic: 99, Smithing: 99 } }))).toBe(true);
    });
    test('a Staff of fire in the pack is wielded before anything else', () => {
        expect(next(west, view({ inv: { ...ore, 'Staff of fire': 1 } }))).toBe('wield-fire');
        expect(west.kit).toContainEqual({ item: 'Staff of fire', count: 1 });
    });
    test('it refuses below Magic 43', () => {
        const req = west.requires!['Magic 43+']!;
        expect(req(view({ levels: { Magic: 42 } }))).toBe(false);
        expect(req(view({ levels: { Magic: 43 } }))).toBe(true);
    });
    test.each([
        ['west', west],
        ['east', east],
    ])('%s refuses below Smithing 33', (_, plan) => {
        const req = plan.requires!['Smithing 33+']!;
        expect(req(view({ levels: { Smithing: 32 } }))).toBe(false);
        expect(req(view({ levels: { Smithing: 33 } }))).toBe(true);
    });
});
