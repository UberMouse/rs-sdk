// The library's route-before-<leg> saves, and what load.ts --leg-diff says of another save.
import { TAKEN_OVER } from '../../../tools/plan-view/splits';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import type { LegSpec, RouteDef } from '../../../lib/route';
import route from '../../../routes/ironman';
import { createSaveData } from '../../../../sdk/test/utils/save-generator';
import {
    fitLine,
    legDiff,
    legDiffLines,
    legSaveName,
    noLegSave,
    routeFit,
    runLegSaves,
    savedLegs,
} from '../../../tools/lib/route-saves';
import { listLibrary, readLibrarySave } from '../../../tools/lib/save-library';
import { viewOfSave } from '../../../tools/lib/save-view';

const COINS = 995;
const SWORDFISH = 373;

// The route changes more often than an account can be played to its legs, so nothing here counts on today's legs: which
// have no save is `load.ts --legs`, and how a save differs from today's order is what `load.ts --leg` prints.
test('every route-before save decodes, says what it is, and its leg exists or it says the leg is gone', () => {
    const legs = new Set(route.legs.map(l => legSaveName(l.name)));
    const wrong = listLibrary()
        .entries.filter(e => e.name.startsWith(legSaveName('')))
        .flatMap(({ name }) => {
            const { bytes, entry } = readLibrarySave(name);
            const ok =
                viewOfSave(bytes).level('Hitpoints') >= 10 && entry.purpose.startsWith('Iron Man route, the account');
            const placed = legs.has(name) || entry.purpose.includes('leg gone');
            return [
                ...(ok ? [] : [`${name}: does not decode, or its purpose does not say what it is`]),
                ...(placed
                    ? []
                    : [`${name}: no such leg now; put "leg gone" in the purpose in conductor/saves/${name}.json`]),
            ];
        });
    expect(wrong).toEqual([]);
});

const leg = (name: string, level: number): LegSpec => ({ name, plan: name, until: v => v.level('Magic') >= level });
const small: RouteDef = {
    name: 'small',
    legs: [leg('one', 10), leg('two', 20), leg('three', 30), leg('four', 40)],
};
const withMagic = (level: number) => createSaveData({ skills: { Magic: level } });
const names = new Set(['route-before-one', 'route-before-two', 'route-before-old', 'lumbridge']);

describe('a route and its saves', () => {
    test('the fit names the earlier goals unmet and the later ones met', () => {
        expect(routeFit(small, 'two', withMagic(10))).toEqual({ missing: [], ahead: [] });
        expect(routeFit(small, 'three', withMagic(10))).toEqual({ missing: ['two'], ahead: [] });
        expect(routeFit(small, 'two', withMagic(30))).toEqual({ missing: [], ahead: ['two', 'three'] });
        expect(fitLine('two', { missing: [], ahead: [] })).toBe('');
        expect(fitLine('three', routeFit(small, 'three', withMagic(10)))).toContain('--from three');
    });

    test('a leg without a save is named with the nearest earlier one that has it', () => {
        expect(noLegSave(small, 'four', names)).toBe(
            'no save was taken before leg "four"; the nearest earlier one is two: load --leg two',
        );
        expect(noLegSave(small, 'one', new Set())).toBe('no save was taken before leg "one"');
        expect(noLegSave(small, 'five', names)).toContain('no leg "five" in route small; legs: one, two');
    });

    test('the listing has every leg, and the saves of legs gone', () => {
        const { legs, gone } = savedLegs(small, names);
        expect(legs.filter(l => !l.saved).map(l => l.leg)).toEqual(['three', 'four']);
        expect(gone).toEqual(['route-before-old']);
    });

    test("a run's own saves: the newest before each leg, none for a leg it did not save", () => {
        const dir = mkdtempSync(join(tmpdir(), 'route-saves-'));
        try {
            for (const f of ['2026-01-01T00-00-00-000Z', '2026-01-02T00-00-00-000Z'])
                writeFileSync(join(dir, `${f}-before-two.sav`), withMagic(10));
            expect(runLegSaves(small, dir).map(f => f.file?.split('/').at(-1) ?? null)).toEqual([
                null,
                '2026-01-02T00-00-00-000Z-before-two.sav',
                null,
                null,
            ]);
        } finally {
            rmSync(dir, { recursive: true });
        }
    });
});

describe('legDiff', () => {
    const base = createSaveData({ skills: { Magic: 66 }, bank: [{ id: COINS, count: 100 }] });

    test('names only what the save has more of, wherever it is kept', () => {
        const richer = createSaveData({
            skills: { Magic: 70, Attack: 40 },
            inventory: [{ id: COINS, count: 50 }],
            bank: [
                { id: COINS, count: 100 },
                { id: SWORDFISH, count: 12 },
            ],
            varps: { 63: 6 },
        });
        const d = legDiff(richer, base);
        expect(d.levels.toSorted()).toEqual(['Attack 40 (1 there)', 'Magic 70 (66 there)']);
        expect(d.coins).toBe(50);
        expect(d.items).toEqual(['12 Swordfish']);
        expect(d.quests).toEqual(['Rune Mysteries Quest done, stage 6 (0 there)']);
        expect(legDiffLines(d, 'x')[0]).toContain('more than route-before-x');
    });

    test('a poorer save has nothing more', () => {
        const d = legDiff(createSaveData({}), base);
        expect(d).toEqual({ levels: [], coins: 0, items: [], quests: [] });
        expect(legDiffLines(d, 'x')).toEqual(['nothing more than route-before-x']);
    });
});

test('viewOfSave reads the bank, the levels and the quest tab', () => {
    const save = createSaveData({ skills: { Crafting: 80 }, bank: [{ id: COINS, count: 59_766 }], varps: { 63: 6 } });
    const v = viewOfSave(save);
    expect(v.level('Crafting')).toBe(80);
    expect(v.questDone('runemysteries')).toBe(true);
    expect(v.questDone('waterfall')).toBe(false);
    expect(v.bank('Coins')).toBe(59_766);
});

test("the split timer knows which leg does the rest of each leg's dead ends", () => {
    const inRoute = new Set(route.legs.map(l => l.name));
    expect(route.legs.filter(l => l.deadEnds?.length).map(l => l.name)).toEqual(Object.keys(TAKEN_OVER));
    expect(Object.values(TAKEN_OVER).filter(l => l !== null && !inRoute.has(l))).toEqual([]);
});
