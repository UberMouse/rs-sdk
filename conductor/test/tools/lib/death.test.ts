// The account a death leaves behind (server/content/scripts/player/scripts/death.rs2), written back as a save.
import { describe, expect, test } from 'bun:test';
import { createSaveData } from '../../../../sdk/test/utils/save-generator';
import { configId } from '../../../lib/packs';
import { deathOf, deathSave, RESPAWN } from '../../../tools/lib/death';
import { decodeSave, saveProgress } from '../../../tools/lib/save-file';
import { listLibrary, readLibrarySave } from '../../../tools/lib/save-library';

const id = (obj: string) => configId('obj', obj)!;
const COINS = id('coins');
const SWORDFISH = id('swordfish');
const LONGSWORD = id('dragon_longsword');
const PLATE = id('mithril_platebody');
const LAW = id('lawrune');
const names = (l: { name: string; count: number }[]) => l.map(i => `${i.count} ${i.name}`);

describe('deathOf', () => {
    test('keeps the three dearest single items, one of a stack, and drops the rest', () => {
        const d = deathOf(
            [
                [COINS, 50_000],
                [SWORDFISH, 1],
                [LAW, 28],
            ],
            [[LONGSWORD, 1], null, [PLATE, 1]],
        );
        expect(names(d.kept)).toEqual(['1 Dragon longsword', '1 Mithril platebody', '1 Swordfish']);
        expect(names(d.dropped)).toEqual(['50000 Coins', '28 Law rune']);
        expect(d.destroyed).toEqual([]);
    });

    test('a skull keeps nothing, Protect Item one more', () => {
        const pack: [number, number][] = [
            [LONGSWORD, 1],
            [PLATE, 1],
            [SWORDFISH, 1],
            [SWORDFISH, 1],
        ];
        expect(deathOf(pack, [], { skulled: true }).kept).toEqual([]);
        expect(names(deathOf(pack, [], { skulled: true, protectItem: true }).kept)).toEqual(['1 Dragon longsword']);
        expect(deathOf(pack, [], { protectItem: true }).dropped).toEqual([]);
    });

    test('a quest item the server destroys on death is neither kept nor dropped', () => {
        const d = deathOf(
            [
                [id('viking_key'), 1],
                [SWORDFISH, 1],
            ],
            [],
        );
        expect(names(d.destroyed)).toHaveLength(1);
        expect(names(d.kept)).toEqual(['1 Swordfish']);
    });
});

describe('deathSave', () => {
    test('writes the save back with only the pack, the gear, the place and the levels it stands at changed', () => {
        const before = createSaveData({
            position: { x: 2902, z: 9802 },
            skills: { Prayer: 60, Attack: 70 },
            current: { Prayer: 3 },
            inventory: [{ id: COINS, count: 9_000 }, ...Array.from({ length: 4 }, () => ({ id: SWORDFISH, count: 1 }))],
            equipment: [{ id: PLATE, count: 1, slot: 4 }],
            bank: [{ id: LAW, count: 400 }],
            varps: { 65: 10 },
        });
        const { bytes, at } = deathSave(before);
        const [a, b] = [decodeSave(before), decodeSave(bytes)];
        expect(at).toEqual({ x: 2902, z: 9802, level: 0 });
        expect(b.position).toEqual(RESPAWN);
        expect(b.worn).toEqual([]);
        expect(b.inventory.map(i => [i.id, i.count])).toEqual([
            [PLATE, 1],
            [SWORDFISH, 1],
            [SWORDFISH, 1],
        ]);
        expect(b.bank).toEqual(a.bank);
        expect(b.levels).toEqual(a.levels);
        expect(b.varps).toEqual(a.varps);
    });

    test('every route-before save survives it, Iron Man block and playtime included', () => {
        for (const e of listLibrary().entries.filter(x => x.name.startsWith('route-before-'))) {
            const { bytes } = readLibrarySave(e.name);
            const dead = deathSave(bytes).bytes;
            expect(decodeSave(dead).ironman).toEqual(decodeSave(bytes).ironman);
            expect(decodeSave(dead).bank).toEqual(decodeSave(bytes).bank);
            expect(saveProgress(dead)).toEqual(saveProgress(bytes));
        }
    });
});
