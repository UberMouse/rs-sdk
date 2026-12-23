// Magic's end by teleports: how many Laws it asks of the altar, and which phase runs.
import { describe, expect, test } from 'bun:test';
import { routeView } from '../../lib/route';
import { MAX_XP, xpForLevel } from '../../lib/xp';
import plan, { castLaws } from '../../plans/magic-casts';
import { world } from '../world';

const CAMELOT = { x: 2757, z: 3478 };
const mage = (magicXp: number, runecraftXp = MAX_XP) =>
    world()
        .skill('Magic', magicXp >= MAX_XP ? 99 : 98, magicXp)
        .skill('Runecraft', runecraftXp >= MAX_XP ? 99 : 60, runecraftXp);
const at = (w: ReturnType<typeof mage>, bank: Record<string, number> = {}) =>
    routeView(w.build(), new Map(Object.entries(bank)));
const first = (v: ReturnType<typeof at>) => plan.phases.find(p => !p.when || p.when(v))?.name;
/** With runes for some casts in the pack, standing at `spot`. */
const ready = (spot: { x: number; z: number }) => {
    const w = mage(MAX_XP - 72_000).player({ at: spot });
    return at(w.inv('Law rune', 5).inv('Water rune', 5).inv('Air rune', 25));
};

describe('magic-casts', () => {
    test('Laws for the casts missing and five over, none at Magic 99', () => {
        expect(castLaws(at(mage(MAX_XP - 72_000)))).toBe(56 + 5);
        expect(castLaws(at(mage(MAX_XP)))).toBe(0);
    });

    test('the casts of the Runecraft trips still to come are taken off', () =>
        expect(castLaws(at(mage(MAX_XP - 72_000, xpForLevel(60))))).toBe(0));

    test('to Falador from Camelot, to Camelot from anywhere else', () => {
        expect(first(ready(CAMELOT))).toBe('to-falador');
        expect(first(ready({ x: 2964, z: 3378 }))).toBe('to-camelot');
    });

    test('the last cast to Camelot needs no Water rune', () => {
        const w = mage(MAX_XP - 1_000)
            .player({ at: { x: 2964, z: 3378 } })
            .equipment({ name: 'Staff of air', id: 1381 });
        expect(first(at(w.inv('Law rune', 1)))).toBe('to-camelot');
    });

    test('with no rune left for a cast it ends as no-runes', () => {
        const ends = plan.deadEnds!['no-runes']!;
        const all = { 'Law rune': 3, 'Water rune': 3, 'Air rune': 15 };
        expect(ends(at(mage(MAX_XP - 72_000), all))).toBe(false);
        // Camelot takes no Water: only from there is it the end
        const water = { ...all, 'Water rune': 0 };
        const there = mage(MAX_XP - 72_000).player({ at: CAMELOT });
        expect([ends(at(mage(MAX_XP - 72_000), water)), ends(at(there, water))]).toEqual([false, true]);
        for (const gone of ['Law rune', 'Air rune'])
            expect([gone, ends(at(mage(MAX_XP - 72_000), { ...all, [gone]: 0 }))]).toEqual([gone, true]);
        expect(ends(at(mage(MAX_XP - 72_000), { ...all, 'Air rune': 0, 'Staff of air': 1 }))).toBe(false);
    });
});
