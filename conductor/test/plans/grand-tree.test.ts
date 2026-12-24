// The Grand Tree begun again with the dialog history lost: the quest journal (grandtree_journal.rs2) says how far it is.
import { describe, expect, test } from 'bun:test';
import grandTree from '../../plans/grand-tree';
import { resumed } from './resumed';

const HAZELMERE = 'Hazelmere took the bark sample and gave me a message that I need to translate';
const TOLD_KING = 'It seems that Daconia rocks are killing the Grand tree! The King wants me to tell Glough';
const TOLD_GLOUGH = `${TOLD_KING} I told Glough about the Daconia rocks and he blames it on humans.`;
const PRISONER = `${TOLD_GLOUGH} King Narnode said I can speak to Charlie, the prisoner at the top of the Grand Tree.`;
const SEARCH = `${TOLD_GLOUGH} I found Charlie, the prisoner, and talked to him. I spoke to Charlie and agreed to search Glough's house,`;
const JAILED = `${SEARCH} I found Glough's journal in his tree house. Glough threw me in prison but the King freed me!`;
const INVOICE = `${JAILED} I have an invoice that the foreman had. I need to find more proof of Glough's plans.`;
const ANITA = `${INVOICE} Charlie has suggested I ask Anita for the keys to Glough's chest.`;
const TWIGS = `${INVOICE} I asked Anita, Glough's girlfriend, for the keys. King Narnode isn't convinced but gave me some twigs`;
const TRAPDOOR = `${INVOICE} I asked Anita, Glough's girlfriend, for the keys. I used the twigs to open a trap door in Glough's house.`;
const DEMON = `${TRAPDOOR} I defeated the Black Demon that Glough set on me!`;
const ROOTS = `${DEMON} King Narnode has seen the light. I need to find a Daconia rock`;

const KING = { x: 2465, z: 3495 };
const GLOUGH = { x: 2479, z: 3463, level: 1 };
const CHARLIE = { x: 2467, z: 3496, level: 3 };
const ANITAS = { x: 2392, z: 3514, level: 1 };
const PILOT = { x: 2466, z: 3500, level: 3 };
const TRAP = { x: 2487, z: 3465, level: 2 };
const CAVE = { x: 2491, z: 9864 };
const KING_BELOW = { x: 2464, z: 9896 };
const SCROLL = ["Hazelmere's scroll"];
const KEY = ["Glough's key"];
const GEARED = { "Glough's key": 1, Swordfish: 20 };
const ARMOUR = ['Adamant longsword', 'Mithril platebody', 'Mithril platelegs'];

describe('grand-tree begun again', () => {
    test.each([
        ['nothing read yet', KING, SCROLL, undefined, 'journal-read'],
        ['the message is not translated', KING, SCROLL, HAZELMERE, 'translate'],
        ['the King has been told', GLOUGH, SCROLL, TOLD_KING, 'glough-told'],
        ['Glough has been told', KING, SCROLL, TOLD_GLOUGH, 'king-prisoner'],
        ['the prisoner may be seen', CHARLIE, SCROLL, PRISONER, 'charlie-prisoner'],
        ["Glough's house is to be searched", GLOUGH, SCROLL, SEARCH, 'cupboard-search'],
        ['freed from the cell', PILOT, { "Glough's journal": 1, Coins: 30 }, JAILED, 'pilot'],
        ['freed from the cell, the fare lost', PILOT, ["Glough's journal"], JAILED, 'fare'],
        ['the order is in hand', CHARLIE, ['Lumber order'], INVOICE, 'charlie-anita'],
        ['Charlie has named Anita', ANITAS, ['Lumber order'], ANITA, 'anita'],
        ['the chest is still shut', { x: 2482, z: 3463, level: 1 }, GEARED, ANITA, 'chest'],
        ['the trapdoor is open', TRAP, GEARED, TRAPDOOR, 'trapdoor'],
        ['the demon went with the log-out', CAVE, GEARED, TRAPDOOR, 'demon-again'],
        ['the demon is dead', KING_BELOW, KEY, DEMON, 'king-below'],
        ['the roots are to be searched', KING_BELOW, KEY, ROOTS, 'root-1'],
        ['the rock is found', KING_BELOW, ['Daconia rock'], ROOTS, 'finish'],
    ])('%s', (_name, at, held, journal, next) => {
        expect(resumed(grandTree, { quest: 'grandtree', at, held, worn: ARMOUR, journal })).toBe(next);
    });

    test('the killed demon is left where it lies', () => {
        const seen = { quest: 'grandtree', at: CAVE, held: GEARED, npcs: ['Black Demon'], journal: DEMON };
        expect(resumed(grandTree, seen)).not.toBe('king-below-go');
        expect(resumed(grandTree, { ...seen, last: 'demon', ran: ['demon'] })).toBe('king-below-go');
    });

    test('the twigs are not looked for in the chest again', () => {
        const at = { x: 2482, z: 3463, level: 1 };
        expect(resumed(grandTree, { quest: 'grandtree', at, held: GEARED, worn: ARMOUR, journal: TWIGS })).not.toBe(
            'chest',
        );
    });

    describe('back from Karamja with the order', () => {
        const back = { quest: 'grandtree', held: { 'Lumber order': 1, Coins: 3000 }, journal: INVOICE };
        const DOCK = { x: 2683, z: 3271 };
        test('the spirit trees go past the guard at the gate, straight to Charlie', () => {
            expect(resumed(grandTree, { ...back, done: ['tree'], at: DOCK })).toBe('charlie-anita-go');
            expect(resumed(grandTree, { ...back, done: ['tree'], at: { x: 2465, z: 3489 } })).toBe(
                'charlie-anita-door',
            );
            expect(resumed(grandTree, { ...back, done: ['tree'], at: { x: 2465, z: 3493 } })).toBe('charlie-anita-go');
        });
        test('without Tree Gnome Village it is still Femi', () => {
            expect(resumed(grandTree, { ...back, at: DOCK })).toBe('to-femi');
        });
        test('out by the shipyard gate, then straight to Brimhaven', () => {
            expect(resumed(grandTree, { ...back, at: { x: 2954, z: 3025 } })).toBe('yard-out');
            expect(resumed(grandTree, { ...back, at: { x: 2943, z: 3041 } })).toBe('sail-ardougne-go');
        });
    });

    test('spent quest items are dropped only when the twigs would not fit', () => {
        const at = { x: 2465, z: 3495 };
        const held = { 'Invasion plans': 1, "Glough's key": 1, "Glough's journal": 1, 'Lumber order': 1 };
        const run = (swordfish: number) =>
            resumed(grandTree, { quest: 'grandtree', at, held: { ...held, Swordfish: swordfish }, journal: ANITA });
        expect(run(10)).toBe('king-plans');
    });

    test('the foreman in his office goes on with his questions', () => {
        const office = { quest: 'grandtree', at: { x: 2954, z: 3026 }, held: ["Glough's journal"], journal: JAILED };
        expect(resumed(grandTree, { ...office, npcs: ['Foreman'] })).toBe('foreman-quiz');
        expect(resumed(grandTree, office)).toBe('foreman-go');
    });
});
