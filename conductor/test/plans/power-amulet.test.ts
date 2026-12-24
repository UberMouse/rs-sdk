import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import poisonDagger, { poisonWanted } from '../../plans/poison-dagger';
import powerAmulet, { amuletWanted } from '../../plans/power-amulet';
import { resumed } from './resumed';

const AL_KHARID = { x: 3275, z: 3186 };
const ZANARIS = { x: 3153, z: 9548 };
const KIT = { 'Earth rune': 10, Coins: 90, 'Dramen staff': 1, 'Dragon dagger(p)': 1 };
const STRUNG = { 'Diamond amulet': 1700 };
const next = (held: Record<string, number>, at = AL_KHARID, ids: Record<string, number> = {}, worn: string[] = []) =>
    resumed(powerAmulet, { quest: 'waterfall', done: ['zanaris'], at, held, ids, worn });

describe('power-amulet', () => {
    const pieces = { Diamond: 1, 'Gold bar': 1, 'Ball of wool': 1, ...KIT };
    test('bank, mould, furnace, string', () => {
        expect(next({})).toBe('bank');
        expect(next(pieces)).toBe('mould');
        expect(next({ ...pieces, 'Amulet mould': 1 }, { x: 3322, z: 3194 })).toBe('to-furnace');
        expect(next({ ...pieces, 'Amulet mould': 1 })).toBe('craft');
        const unstrung = { 'Diamond amulet': 1, 'Ball of wool': 1, ...KIT };
        expect(next(unstrung, AL_KHARID, { 'Diamond amulet': 1681 })).toBe('string');
    });
    test('strung without a Cosmic rune: Zanaris behind the Dramen staff, then the beings; with one, the enchant', () => {
        const strung = { 'Diamond amulet': 1, ...KIT };
        expect(next(strung, AL_KHARID, STRUNG)).toBe('wield-staff');
        const { 'Dramen staff': _, ...rest } = strung;
        expect(next(rest, AL_KHARID, STRUNG, ['Dramen staff'])).toBe('to-zanaris');
        expect(next(rest, ZANARIS, STRUNG, ['Dramen staff'])).toBe('beings');
        expect(next({ ...rest, 'Cosmic rune': 2 }, ZANARIS, STRUNG)).toBe('enchant');
    });
    test('a strung amulet without the runes goes back to the bank', () => {
        expect(next({ 'Diamond amulet': 1, Coins: 90 }, AL_KHARID, STRUNG)).toBe('bank');
    });
});

/** A view of an account by its bank alone (undefined: not seen yet). */
const banked = (bank: Record<string, number> | undefined, levels: Record<string, number> = {}) =>
    ({
        state: { inventory: [] },
        held: () => 0,
        worn: () => 0,
        inv: () => 0,
        questDone: () => true,
        level: (skill: string) => levels[skill] ?? 99,
        bank: (item: string) => (bank === undefined ? undefined : (bank[item] ?? 0)),
    }) as unknown as PlanView;

describe('amuletWanted', () => {
    const all = { Diamond: 1, 'Gold bar': 1, 'Ball of wool': 1, Coins: 5000, 'Earth rune': 10, 'Dramen staff': 1 };
    test('only with every piece and both levels, and until there is one', () => {
        expect(amuletWanted(banked(undefined))).toBe(true);
        expect(amuletWanted(banked(all))).toBe(true);
        expect(amuletWanted(banked({ ...all, Diamond: 0 }))).toBe(false);
        // an amulet already made waives its pieces, not the enchant's runes or the way to the Cosmic one
        const unstrung = { 'Diamond amulet': 1, 'Earth rune': 10, 'Dramen staff': 1 };
        expect(amuletWanted(banked(unstrung))).toBe(true);
        expect(amuletWanted(banked({ ...unstrung, 'Earth rune': 9 }))).toBe(false);
        expect(amuletWanted(banked({ ...unstrung, 'Dramen staff': 0 }))).toBe(false);
        expect(amuletWanted(banked({ ...unstrung, 'Dramen staff': 0, 'Cosmic rune': 1 }))).toBe(true);
        expect(amuletWanted(banked({ ...all, 'Amulet of power': 1 }))).toBe(false);
        expect(amuletWanted(banked(all, { Crafting: 69 }))).toBe(false);
        expect(amuletWanted(banked(all, { Magic: 56 }))).toBe(false);
        // what the plan's bank visit needs too: short of one, the leg is skipped, not failed
        for (const short of [{ 'Earth rune': 9 }, { 'Dramen staff': 0 }, { Coins: 99 }])
            expect(amuletWanted(banked({ ...all, ...short }))).toBe(false);
    });
});

const phaseOf = (held: string[], worn: string[] = []) =>
    resumed(poisonDagger, { quest: 'waterfall', at: AL_KHARID, held, worn });

describe('poison-dagger', () => {
    test('takes a worn dagger off, fetches the poison and uses it', () => {
        expect(phaseOf([], ['Dragon dagger'])).toBe('unwield');
        expect(phaseOf(['Dragon dagger'])).toBe('bank');
        expect(phaseOf(['Dragon dagger', 'Weapon poison'])).toBe('poison');
    });
    test('wanted for a plain dagger with a poison banked', () => {
        const both = { Coins: 1, 'Dragon dagger': 1, 'Weapon poison': 3 };
        expect(poisonWanted(banked(both))).toBe(true);
        expect(poisonWanted(banked({ ...both, 'Weapon poison': 0 }))).toBe(false);
        expect(poisonWanted(banked({ ...both, 'Dragon dagger(p)': 1 }))).toBe(false);
        expect(poisonWanted(banked({ Coins: 1, 'Weapon poison': 3, 'Dragon longsword': 1 }))).toBe(false);
    });
});

const beingsParams = (points: number) =>
    (powerAmulet.phases.find(p => p.name === 'beings')!.params as (v: PlanView) => { prayers?: string[] })({
        ...banked({}),
        state: { inventory: [], prayers: { prayerPoints: points } },
    } as unknown as PlanView);

/** Dommik's shelf was seen that often, with these objects held. */
const after = (held: number[], seen: number) =>
    ({
        worn: () => 0,
        held: () => 0,
        inv: () => 0,
        count: () => seen,
        state: { inventory: held.map(id => ({ id })) },
    }) as unknown as PlanView;

test("without Dommik's mould the plan ends, unless the amulet is made already", () => {
    expect([0, 1].map(seen => powerAmulet.until!(after([], seen)))).toEqual([false, true]);
    expect(powerAmulet.until!(after([1700], 1))).toBe(false);
});

describe('the beings fight', () => {
    test('prays with points, and fights on without: the task refuses a prayer with none', () => {
        expect(beingsParams(30).prayers).toEqual(['Protect from Melee', 'Ultimate Strength']);
        expect(beingsParams(0).prayers).toBeUndefined();
    });
});
