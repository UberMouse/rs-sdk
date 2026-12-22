// Death Plateau begun again with the dialog history lost: the quest journal (death_journal.rs2) says how far it is.
import { describe, expect, test } from 'bun:test';
import deathPlateau from '../../plans/death-plateau';
import { resumed } from './resumed';

const ASKED = "The guard wouldn't talk to me!";
const OPEN = 'I have found the combination to the equipment room and unlocked the door.';
const BOOTS = `${OPEN} I found the sherpa's house. Tenzing gave me his climbing boots`;
const PRICE = `${BOOTS} Dunstan will help me if I get his son signed up`;
const CERT = `${BOOTS} I have given Dunstan the certificate to prove that his son has been signed up`;
const PAID = `${OPEN} I found the sherpa's house. I gave Tenzing the ten loaves of bread, ten cooked trout`;
const SAFE = `I have found another way up Death Plateau for Denulth. ${PAID}`;

const CASTLE = { x: 2903, z: 3564, level: 1 };
const HAROLD = { x: 2905, z: 3539, level: 1 };
const DOOR = { x: 2896, z: 3564 };
const CAMP = { x: 2895, z: 3528 };
const HUT = { x: 2820, z: 3556 };
const PATH = { x: 2830, z: 3600 };

/** With `food` of what Tenzing wants, and more coins than the plan takes. */
const pick = (at: { x: number; z: number; level?: number }, items: string[], journal?: string, food = 10) =>
    resumed(deathPlateau, {
        quest: 'death',
        at,
        held: {
            Coins: 10_000,
            ...(food && { Bread: food, Trout: food }),
            ...Object.fromEntries(items.map(i => [i, 1])),
        },
        journal,
    });

describe('death-plateau begun again', () => {
    test('reads the journal first', () => {
        expect(pick(DOOR, ['Combination'])).toBe('journal-read');
    });

    test.each([
        ['just begun', CAMP, [], 'I also need to find the combination', 'eohric-1'],
        ['Eohric has spoken', CASTLE, [], 'Eohric said that the equipment room guard is staying at', 'door-duty'],
        ['Harold has been asked', CASTLE, [], ASKED, 'eohric-2'],
        ['the drink is next', CASTLE, [], `${ASKED} Eohric says to buy the guard a drink`, 'to-bar'],
        ['the drink is his', HAROLD, [], `${ASKED} I bought the guard a drink`, 'gamble-5'],
        ['the balls are not in place', DOOR, ['Combination'], 'and unlock the door.', 'ball-blue'],
        ['the door is open', DOOR, ['Combination'], OPEN, 'cave-in'],
        ['Saba has spoken', CAMP, ['Combination'], `${OPEN} there is a sherpa living nearby`, 'hut-door'],
        ['the boots go to Dunstan', CAMP, ['Combination', 'Climbing boots'], BOOTS, 'dunstan-deal'],
        ['Dunstan has named his price', CAMP, ['Combination', 'Climbing boots'], PRICE, 'denulth-cert'],
        ['Dunstan waits for the bar', CAMP, ['Combination', 'Climbing boots', 'Iron bar'], CERT, 'dunstan-spikes'],
        ['the path is not walked yet', HUT, ['Combination', 'Secret way map'], PAID, 'stile-in'],
        ['the path is safe', PATH, ['Combination', 'Secret way map'], SAFE, 'path-back'],
    ])('%s', (_name, at, items, journal, next) => {
        expect(pick(at, items, journal)).toBe(next);
    });

    test('a talk cut short after Tenzing took the food goes back to him, not to the baker', () => {
        expect(pick(HUT, ['Combination'], PAID, 0)).toBe('tenzing-give');
        expect(pick(CAMP, ['Combination'], PAID, 0)).toBe('hut-door');
    });
});
