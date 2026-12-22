// Fight Arena begun again with the dialog history lost: the quest journal (arena_journal.rs2) says how far it is.
import { describe, expect, test } from 'bun:test';
import fightArena from '../../plans/fight-arena';
import { resumed } from './resumed';

const DRUNK = 'One of the guards told me that he really likes Khali Brew.';
const KEYS = "After plying one of the guards with some Khali Brew I was able to steal his keys. Now I've got the keys";
const OGRE = 'We went to the arena to save him. I need to protect Jeremy and his father from a huge Ogre.';
const OGRE_DOWN =
    'I had to fight a large Ogre to stop it killing Sir Servil. I should talk to Jeremy in the Fight Arena!';
const CELLS =
    "I had to fight a large Ogre to stop it killing Sir Servil. When I'd defeated it, General Khazard had me locked up.";
const SCORPION = `${CELLS} After I'd defeated the Scorpion, General Khazard ordered me to fight his pet, Bouncer.`;
const BOUNCER = `${CELLS} I defeated a giant Scorpion and a monstrous dog in the Fight Arena. General Khazard agreed to release the Servils, but he wants to kill me himself!`;
const FREED = `${CELLS} I defeated a giant Scorpion and a monstrous dog in the Fight Arena. General Khazard agreed to release the Servils. He challenged me to fight him, but I ran away.`;

const GUARD = { x: 2615, z: 3141 };
const ARENA = { x: 2603, z: 3154 };
const CELL = { x: 2600, z: 3142 };
const OUTSIDE = { x: 2607, z: 3151 };
const PACK = { 'Khazard cell keys': 1, Swordfish: 10 };
/** Protect from Melee, which the plan puts on before anything else in there. */
const PROTECT = 14;
const worn = ['Khazard armour', 'Khazard helmet'];

describe('fight-arena begun again', () => {
    test.each([
        ['nothing read yet', CELL, PACK, [], undefined, 'journal-read'],
        ['the guard wants a brew', GUARD, { Coins: 100 }, [], DRUNK, 'buy-brew'],
        ['the keys are held', GUARD, PACK, [], KEYS, 'free-jeremy'],
        ['the ogre is out', ARENA, PACK, ['Khazard Ogre'], OGRE, 'ogre'],
        ['the ogre is gone, not killed', ARENA, PACK, [], OGRE, 'nudge'],
        ['the ogre is dead', ARENA, PACK, [], OGRE_DOWN, 'nudge'],
        ['in the cell', CELL, PACK, [], CELLS, 'cell-prayers'],
        ['the scorpion is out', ARENA, PACK, ['Khazard Scorpion'], CELLS, 'scorpion'],
        ['the scorpion is to come', ARENA, PACK, [], CELLS, 'nudge'],
        ['the Bouncer is out', ARENA, PACK, ['Bouncer'], SCORPION, 'bouncer'],
        ['the Bouncer is to come', ARENA, PACK, [], SCORPION, 'nudge'],
        ['the General has not spoken', ARENA, PACK, [], BOUNCER, 'nudge'],
        ['the Servils are free', ARENA, PACK, ['General Khazard'], FREED, 'arena-exit'],
        ['the Servils are free, out of the arena', OUTSIDE, PACK, [], FREED, 'protect-off'],
    ])('%s', (_name, at, held, npcs, journal, next) => {
        expect(resumed(fightArena, { quest: 'arena', at, held, worn, npcs, prayer: PROTECT, journal })).toBe(next);
    });

    test('the prayer comes before the journal in the arena', () => {
        expect(resumed(fightArena, { quest: 'arena', at: ARENA, held: PACK, worn })).toBe('protect-on');
    });

    test('in the cell the guard has had his say', () => {
        expect(resumed(fightArena, { quest: 'arena', at: CELL, held: PACK, worn, journal: CELLS })).toBe('hengrad');
    });

    // The journal does not open under attack.
    test.each([
        ['Khazard Ogre', 'ogre'],
        ['Khazard Scorpion', 'scorpion'],
        ['Bouncer', 'bouncer'],
        ['General Khazard', 'arena-exit'],
    ])('in the fight with the %s', (npc, next) => {
        const at = { quest: 'arena', at: ARENA, held: PACK, worn, prayer: PROTECT };
        expect(resumed(fightArena, { ...at, npcs: [npc], inCombat: true })).toBe(next);
    });
});
