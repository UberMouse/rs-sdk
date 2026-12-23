// The fresh Iron Man's first Magic Guild visit, right after Magic 66: the runes the quest legs' walks teleport with
// (lib/teleport-kit.ts; every Camelot, Varrock, Lumbridge and Falador cast of those legs: their replays cast 23 times,
// with under 80 Air runes).
// No Law rune is sold anywhere the account can get to before Magic 66. A store others have bought from gives what it has.
import { guildRunes } from '@conductor/plans/lib/guild-runes';

export const TELEPORT_VISIT = {
    'Law rune': () => 50,
    'Air rune': () => 150,
    'Water rune': () => 40,
    'Earth rune': () => 20,
    'Fire rune': () => 20,
};

export default guildRunes(
    'guild-runes-teleport',
    'Law and elemental runes at the Magic Guild store for the teleports of the quest legs, taking what it has if short',
    TELEPORT_VISIT,
);
