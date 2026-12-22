import { describe, expect, test } from 'bun:test';
import { type CollisionList, collisionBytes, eachRow, readRows, ROW_WIDTHS } from '../collision-data';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const rows = (list: CollisionList, text: string): number[] => [...readRows(list, bytes(text))];

describe('collision data reader', () => {
    test('hands out each list of the file, negative numbers and empty lists included', () => {
        const file = '{"tiles":[[0,1,2,-2147483648],[3,4,5,6]],"zones":[[1,8,16]],"doors":[]}';
        expect(rows('tiles', file)).toEqual([0, 1, 2, -2147483648, 3, 4, 5, 6]);
        expect(rows('zones', file)).toEqual([1, 8, 16]);
        expect(rows('doors', file)).toEqual([]);
    });

    test('grows past its first allocation', () => {
        const all = Array.from({ length: 9000 }, (_, i) => [0, i, i]);
        expect(rows('zones', JSON.stringify({ zones: all }))).toEqual(all.flat());
    });

    test.each([
        ['a missing list', '{"tiles":[]}'],
        ['a short row', '{"zones":[[1,2]]}'],
        ['a long row', '{"zones":[[1,2,3,4]]}'],
        ['a number that is not whole', '{"zones":[[1,2,3.5]]}'],
        ['a row that is no list', '{"zones":[1,2,3]}'],
        ['a file cut off in a number', '{"zones":[[1,2,3'],
        ['a file cut off between rows', '{"zones":[[1,2,3],'],
        ['a file cut off before the list ends', '{"zones":[[1,2,3]'],
    ])('throws on %s', (_name, file) => {
        expect(() => eachRow('zones', () => {}, bytes(file))).toThrow(/"zones" list/);
    });

    test('reads the shipped file as JSON.parse does', async () => {
        const parsed = (await Bun.file(`${import.meta.dir}/../collision-data.json`).json()) as Record<
            CollisionList,
            number[][]
        >;
        const file = collisionBytes();
        for (const list of Object.keys(ROW_WIDTHS) as CollisionList[])
            expect(Bun.deepEquals(readRows(list, file), Int32Array.from(parsed[list].flat()))).toBe(true);
    });
});
