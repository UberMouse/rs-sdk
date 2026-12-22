// The Waterfall rush begun again with the client: the quest journal (waterfall_journal.rs2) says how far it is.
import { describe, expect, test } from 'bun:test';
import waterfallRush from '../../plans/waterfall-rush';
import { resumed } from './resumed';

const ALMERA = "The boy, Hudon's looking for treasure in the waterfall.";
const HUDON = 'I found Hudon a short raft ride down the river. Maybe I need to do a little research.';
const BOOK = 'I found a book in the tourist office about Baxtorian.';

const FALLS_ROAD = { x: 2530, z: 3450 };
const ISLAND = { x: 2512, z: 3478 };

const runes = (air: number, earth: number, water: number) => ({
    "Glarial's amulet": 1,
    "Glarial's urn": 1,
    'Air rune': air,
    'Earth rune': earth,
    'Water rune': water,
});

describe('waterfall-rush begun again', () => {
    test.each([
        ['nothing read yet', FALLS_ROAD, [], undefined, 'journal-read'],
        ['Hudon is next', FALLS_ROAD, [], ALMERA, 'to-hudon'],
        ['Hudon has spoken, still on his island', ISLAND, [], HUDON, 'swim'],
        ['Hudon has spoken', FALLS_ROAD, [], HUDON, 'bookcase'],
        ['the book is not read', FALLS_ROAD, ['Book on baxtorian'], HUDON, 'read-book'],
        ['the book is read: the prayer first', FALLS_ROAD, ['Book on baxtorian'], BOOK, 'surface-on'],
        [
            'the pebble in hand: prayer before the walk past the moss giants',
            FALLS_ROAD,
            ["Glarial's pebble"],
            undefined,
            'surface-on',
        ],
        [
            'amulet and urn in hand: prayer before the walk',
            FALLS_ROAD,
            ["Glarial's amulet", "Glarial's urn"],
            undefined,
            'surface-on',
        ],
        ["Golrie's cellar: prayer before the journal", { x: 2540, z: 9560 }, [], undefined, 'cellar-on'],
        [
            'the cellar with the pebble: prayer before the ladder',
            { x: 2540, z: 9560 },
            ["Glarial's pebble"],
            undefined,
            'cellar-on',
        ],
        ["Glarial's tomb: prayer before the journal", { x: 2550, z: 9840 }, [], undefined, 'tomb-on'],
        ['the falls: prayer before the journal', { x: 2580, z: 9880 }, [], undefined, 'falls-on'],
    ])('%s', (_name, at, held, journal, next) => {
        expect(resumed(waterfallRush, { quest: 'waterfall', at, held, journal })).toBe(next);
    });

    const PILLAR_ROOM = { x: 2565, z: 9912 };
    test.each([
        ['the first pillar has its Air rune', runes(5, 6, 6), 'pillar-1-earth'],
        ['the third pillar lacks its Water rune', runes(3, 3, 4), 'pillar-3-water'],
    ])('%s', (_name, held, next) => {
        expect(resumed(waterfallRush, { quest: 'waterfall', at: PILLAR_ROOM, held })).toBe(next);
    });

    test('a rope already bought stays in the pack at the bank', () => {
        const bankPhase = waterfallRush.phases.find(p => p.name === 'start-bank')!;
        expect((bankPhase.params as { depositAllExcept: string[] }).depositAllExcept).toContain('Rope');
    });
});
