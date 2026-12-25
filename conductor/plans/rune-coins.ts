// The coins for the runes from Magic 66 to 99, from the Knights of Ardougne, and Chaos runes from the Paladins where an emptied
// shelf makes them dearer: how many of each the Magic Guild's shelf as last seen says, or a usual one before anybody has
// looked (plans/lib/magic-way.ts).
import { freshKnights } from '@conductor/plans/fresh-knights';
import { chaosWanted, coinsWanted, loaded } from '@conductor/plans/lib/magic-way';

export default freshKnights(coinsWanted, 'rune-coins', { chaos: chaosWanted, over: loaded });
