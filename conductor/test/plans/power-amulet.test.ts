import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import powerAmulet, { amuletWanted } from '../../plans/power-amulet';
import { resumed } from './resumed';

const AL_KHARID = { x: 3275, z: 3186 };
const RUNES = { 'Cosmic rune': 1, 'Earth rune': 10, Coins: 90 };
const next = (held: Record<string, number>, at = AL_KHARID, ids: Record<string, number> = {}) =>
    resumed(powerAmulet, { quest: 'waterfall', at, held, ids });

describe('power-amulet', () => {
    const pieces = { Diamond: 1, 'Gold bar': 1, 'Ball of wool': 1, ...RUNES };
    test('bank, mould, furnace, string, enchant', () => {
        expect(next({})).toBe('bank');
        expect(next(pieces)).toBe('mould');
        expect(next({ ...pieces, 'Amulet mould': 1 }, { x: 3322, z: 3194 })).toBe('to-furnace');
        expect(next({ ...pieces, 'Amulet mould': 1 })).toBe('craft');
        const unstrung = { 'Diamond amulet': 1, 'Ball of wool': 1, 'Amulet mould': 1, ...RUNES };
        expect(next(unstrung, AL_KHARID, { 'Diamond amulet': 1681 })).toBe('string');
        expect(next({ 'Diamond amulet': 1, ...RUNES }, AL_KHARID, { 'Diamond amulet': 1700 })).toBe('enchant');
    });
    test('a strung amulet without the runes goes back to the bank', () => {
        expect(next({ 'Diamond amulet': 1, Coins: 90 }, AL_KHARID, { 'Diamond amulet': 1700 })).toBe('bank');
    });
});

const wanted = (bank: Record<string, number> | undefined, levels: Record<string, number> = {}) =>
    amuletWanted({
        state: { inventory: [] },
        held: () => 0,
        inv: () => 0,
        level: (skill: string) => levels[skill] ?? 99,
        bank: (item: string) => (bank === undefined ? undefined : (bank[item] ?? 0)),
    } as unknown as PlanView);

describe('amuletWanted', () => {
    const all = { Diamond: 1, 'Gold bar': 1, 'Ball of wool': 1, 'Cosmic rune': 2, 'Earth rune': 150, Coins: 5000 };
    test('only with every piece and both levels, and until there is one', () => {
        expect(wanted(undefined)).toBe(true);
        expect(wanted(all)).toBe(true);
        expect(wanted({ ...all, 'Cosmic rune': 0 })).toBe(false);
        expect(wanted({ ...all, 'Amulet of power': 1 })).toBe(false);
        expect(wanted(all, { Crafting: 69 })).toBe(false);
        expect(wanted(all, { Magic: 56 })).toBe(false);
    });
});
