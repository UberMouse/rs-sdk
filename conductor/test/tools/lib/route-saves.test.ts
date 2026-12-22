// The library's route-before-<leg> saves, and what load.ts --leg-diff says of another save.
import { describe, expect, test } from 'bun:test';
import route from '../../../routes/ironman';
import { createSaveData } from '../../../../sdk/test/utils/save-generator';
import { legDiff, legDiffLines, legSaveName, routeFit } from '../../../tools/lib/route-saves';
import { listLibrary, readLibrarySave } from '../../../tools/lib/saves';
import { viewOfSave } from '../../../tools/lib/save-view';

const COINS = 995;
const SWORDFISH = 373;
/** No fresh account has been saved there yet: c5time5 fletched and mined at other places in the order. */
const NO_SAVE = ['fletch-70', 'mining-99'];

describe('route-before saves', () => {
    const names = new Set(listLibrary().entries.map(e => e.name));
    const legs = route.legs.filter(l => l.skip === undefined).map(l => l.name);

    test('every leg of the Iron Man route has one, or is listed as having none', () => {
        expect(legs.filter(l => !names.has(legSaveName(l)))).toEqual(NO_SAVE);
    });

    test('none is left of a leg the route no longer has', () => {
        const known = new Set(legs.map(legSaveName));
        expect([...names].filter(n => n.startsWith('route-before-') && !known.has(n))).toEqual([]);
    });

    test('each leaves its own leg to do', () => {
        const done = legs
            .filter(l => names.has(legSaveName(l)))
            .filter(l => routeFit(route, l, readLibrarySave(legSaveName(l)).bytes).ahead.includes(l));
        // c5time5 had fish left over that cover these two
        expect(done).toEqual(['food-stock', 'quest-food']);
    });

    test('a restart in part 2 does not go back to the knights for the coins it carries', () => {
        for (const leg of ['catherby-shark', 'agility-99'])
            expect(routeFit(route, leg, readLibrarySave(legSaveName(leg)).bytes).missing).not.toContain('thieving99');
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
    const v = viewOfSave(readLibrarySave(legSaveName('waterfall')).bytes);
    expect(v.level('Crafting')).toBe(80);
    expect(v.questDone('priestperil')).toBe(true);
    expect(v.questDone('waterfall')).toBe(false);
    expect(v.bank('Coins')).toBe(59_766);
});
