// The fresh Iron Man's first Magic Guild visit: natures for superheating and high-alching, and the runes of the goutweed
// loop, the potion trips and the Slayer block's teleports. Law is topped to 400; Runecraft buys its own (guild-runes-rc)
// once the stock has had the Slayer block to come back.
import { guildRunes } from '@conductor/plans/lib/guild-runes';
import { naturesWanted } from '@conductor/plans/lib/ironman';

export const FIRST_VISIT = {
    'Nature rune': naturesWanted,
    'Law rune': () => 400,
    'Water rune': () => 300,
    'Air rune': () => 1500,
    'Fire rune': () => 150,
    'Earth rune': () => 150,
};

export default guildRunes(
    'guild-runes-ironman',
    'Nature, Law, Water, Air, Fire and Earth runes at the Magic Guild store: what the Iron Man route still needs of each',
    FIRST_VISIT,
);
