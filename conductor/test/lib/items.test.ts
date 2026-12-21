import { describe, expect, test } from 'bun:test';
import { carried, countItemId, countItems, exactName, held, heldCount, worn, wornCount } from '../../lib/items';
import { world } from '../world';

const s = world()
    .inv('Bronze arrow', 30)
    .inv('Shrimps', 2)
    .equipment({ name: 'Bronze sword' }, { name: 'Bronze arrow', count: 50 })
    .build();

describe('items', () => {
    test('exactName matches the whole name, any case, with regex characters taken literally', () => {
        expect(exactName('Bronze arrow').test('bronze ARROW')).toBe(true);
        expect(exactName('Bronze arrow').test('Bronze arrowtips')).toBe(false);
        expect(exactName('Coins (5)').test('Coins (5)')).toBe(true);
        expect(exactName('a.b').test('axb')).toBe(false);
    });

    test('inventory counts add stack sizes, by name pattern or id', () => {
        expect(countItems(s, /^shrimps$/i)).toBe(2);
        expect(countItems(s, /^bronze arrow$/i)).toBe(30);
        expect(countItemId(s, s.inventory[0]!.id)).toBe(30);
        expect(countItemId(s, -1)).toBe(0);
    });

    test('worn and held counts add the equipment to the inventory', () => {
        expect(wornCount(s, /^bronze arrow$/i)).toBe(50);
        expect(heldCount(s, /^bronze arrow$/i)).toBe(80);
        expect(heldCount(s, /^bronze sword$/i)).toBe(1);
    });

    test('worn, carried and held match an exact name in the equipment, the inventory or either', () => {
        expect(worn(s, 'bronze sword')).toBe(true);
        expect(carried(s, 'Bronze sword')).toBe(false);
        expect(carried(s, 'Shrimps')).toBe(true);
        expect(worn(s, 'Shrimps')).toBe(false);
        expect(held(s, 'Bronze sword')).toBe(true);
        expect(held(s, 'Shrimps')).toBe(true);
        expect(held(s, 'Bronze')).toBe(false);
    });

    describe("an unstrung bow (the strung bow's name, no equip option)", () => {
        const bows = world()
            .inv('Magic shortbow', 1, { options: [], id: 72 })
            .inv('Logs', 3, { options: [] })
            .equipment({ name: 'Shortbow' })
            .build();
        const strung = world()
            .inv('Magic shortbow', 1, { options: [{ text: 'Wield', opIndex: 2 }], id: 861 })
            .build();

        test('is not the bow held, but is an item of its name and id', () => {
            expect(countItems(bows, /^magic shortbow$/i)).toBe(1);
            expect(heldCount(bows, /^magic shortbow$/i)).toBe(0);
            expect(carried(bows, 'Magic shortbow')).toBe(false);
            expect(held(bows, 'Magic shortbow')).toBe(false);
            expect(countItemId(bows, bows.inventory[0]!.id)).toBe(1);
        });

        test('a strung bow of that name, a worn bow and an option-less item that is not a bow still count', () => {
            expect(countItems(strung, /^magic shortbow$/i)).toBe(1);
            expect(carried(strung, 'Magic shortbow')).toBe(true);
            expect(heldCount(bows, /^shortbow$/i)).toBe(1);
            expect(countItems(bows, /^logs$/i)).toBe(3);
            expect(held(bows, 'Logs')).toBe(true);
        });
    });
});
