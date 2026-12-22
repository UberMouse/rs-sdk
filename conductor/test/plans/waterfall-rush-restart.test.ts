// The Waterfall rush begun again with the client: the quest journal (waterfall_journal.rs2) says how far it is.
import { describe, expect, test } from 'bun:test';
import waterfallRush from '../../plans/waterfall-rush';
import { resumed } from './resumed';

const ALMERA = "The boy, Hudon's looking for treasure in the waterfall.";
const HUDON = 'I found Hudon a short raft ride down the river. Maybe I need to do a little research.';
const BOOK = 'I found a book in the tourist office about Baxtorian.';

const FALLS_ROAD = { x: 2530, z: 3450 };
const ISLAND = { x: 2512, z: 3478 };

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
        ["Glarial's tomb: prayer before the journal", { x: 2550, z: 9840 }, [], undefined, 'tomb-on'],
        ['the falls: prayer before the journal', { x: 2580, z: 9880 }, [], undefined, 'falls-on'],
    ])('%s', (_name, at, held, journal, next) => {
        expect(resumed(waterfallRush, { quest: 'waterfall', at, held, journal })).toBe(next);
    });
});
