// Observatory Quest begun again with the dialog history lost: the quest journal (itgronigen_journal.rs2) tells whether the
// Professor has gone ahead to the telescope.
import { describe, expect, test } from 'bun:test';
import { routeView } from '../../lib/route-view';
import observatory from '../../plans/observatory';
import { world } from '../world';
import { resumed } from './resumed';

const LENS = 'he wants me to create the lens by using the molten glass with the mould. Fine by me!';
const AHEAD = `${LENS} The professor has gone ahead to the Observatory. He wants me to meet him there`;
const DUNGEON = { x: 2423, z: 9441 };

describe('observatory begun again', () => {
    test.each([
        ['nothing read yet', undefined, 'journal-read'],
        ['the lens is not made', LENS, 'chest-search'],
        ['the Professor has gone ahead', AHEAD, 'dome-ladder'],
    ])('%s', (_name, journal, next) => {
        expect(resumed(observatory, { quest: 'itgronigen', at: DUNGEON, journal })).toBe(next);
    });
});

// A kit is fetched on every start: begun again after the hand-in, the plan would fetch a second bar it cannot give away.
test('the Bronze bar is asked for only before the quest', () => {
    const v = routeView(world().quests({ itgronigen: 'started' }).build(), new Map());
    expect(observatory.kit).toBeUndefined();
    expect(observatory.needs!.map(n => n.item)).toContain('Bronze bar');
    expect(observatory.needsUnless!(v)).toBe(true);
});
