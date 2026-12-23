// Plague City begun again with the dialog history lost: the quest journal (elena_journal.rs2) says how far it is.
import { describe, expect, test } from 'bun:test';
import plagueCity from '../../plans/plague-city';
import { resumed } from './resumed';

const EDMOND = "I've spoken to Edmond, he's asked me to help find his daughter Elena.";
const DIG = "I've spoken to Edmond about getting into West Ardougne.";
const SOFT = "I've softened the ground in Edmond's garden enough to dig.";
const CLEAR = "I've dug a tunnel into the sewers. I've managed to clear the way into West Ardougne.";
const JETHICK = `${CLEAR} I've spoken to Jethick, he thinks Elena was staying with the Rehnison Family`;
const MILLI = `${JETHICK} I've spoken to Milli about Elena, she says Elena was taken into one of the Plague Houses.`;
const BRAVEK = `${MILLI} Bravek might give me clearance if I make his Hangover Cure.`;

const GARDEN = { x: 2566, z: 3330 };
const SEWER = { x: 2530, z: 9703 };
const WEST = { x: 2533, z: 3305 };
const CURE = ['Bucket of milk', 'Chocolate dust', 'Snape grass'];

const pick = (at: { x: number; z: number }, held: string[], journal?: string) =>
    resumed(plagueCity, { quest: 'elena', at, held, worn: ['Gas mask'], journal });

describe('plague-city begun again', () => {
    test('reads the journal first, once', () => {
        expect(pick(SEWER, [])).toBe('journal-read');
        expect(pick(GARDEN, ['Bucket'], EDMOND)).toBe('edmond-dig');
    });

    test.each([
        ['the ground is still hard', GARDEN, ['Bucket', 'Spade'], DIG, 'fill'],
        ['water is left over', GARDEN, ['Bucket of water', 'Spade'], DIG, 'pour'],
        ['the ground is soft', GARDEN, ['Bucket', 'Spade'], SOFT, 'dig'],
        ['the rope is not tied', SEWER, ['Rope'], `${SOFT} I've dug a tunnel into the sewers.`, 'rope'],
        ['the rope is tied', SEWER, [], "I've tied a rope to the sewer grill but I need help", 'edmond-sewer'],
        ['the grill is off', SEWER, ['Picture'], CLEAR, 'pipe'],
        ['Jethick is next', WEST, ['Picture'], CLEAR, 'jethick'],
        ['the book is in the pack', WEST, ['Picture', 'Book'], JETHICK, 'rehnisons'],
        ['the book went back', WEST, ['Picture'], JETHICK, 'ted'],
        ['Ted has spoken', WEST, [], `${JETHICK} The Rehnisons' daughter Milli may have seen Elena.`, 'milli'],
        ['Milli has spoken', WEST, [], `${MILLI} I need to get access to the Plague House.`, 'house-ask'],
        ['the note is lost', WEST, CURE, BRAVEK, 'bravek-note'],
        ['the note is there', WEST, ['A scruffy note', ...CURE], BRAVEK, 'cure-milk'],
        ['Elena is free', SEWER, ['A small key'], `${BRAVEK} I've freed Elena from the Plague House.`, 'mud-pile'],
    ])('%s', (_name, at, items, journal, next) => {
        expect(pick(at, items, journal)).toBe(next);
    });

    test('a spare rope is not tied to a pipe that is open: only the pipe, busy with another player, is left', () => {
        const rope = plagueCity.phases.find(p => p.name === 'rope')!;
        const only = { ...plagueCity, phases: [rope] };
        const at = { quest: 'elena', at: SEWER, held: ['Rope'], worn: ['Gas mask'] };
        expect(resumed(only, { ...at, journal: `${SOFT} I've dug a tunnel into the sewers.` })).toBe('rope');
        expect(resumed(only, { ...at, journal: CLEAR })).toBeUndefined();
    });

    test('once clearance is needed it goes to the Clerk', () => {
        const said = `${MILLI} I need clearance from either the Head Mourner or Bravek to get into the Plague House`;
        expect(pick({ x: 2533, z: 3272 }, CURE, said)).toMatch(/clerk/);
    });
});
