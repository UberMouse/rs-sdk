// The coins for the runes from Magic 66 to 99, from the Knights of Ardougne, and Chaos runes from the Paladins where an emptied
// shelf makes them dearer: how many of each the Magic Guild's shelf as last seen says, or a usual one before anybody has
// looked (plans/lib/magic-way.ts).
import { freshKnights } from '@conductor/plans/fresh-knights';
import { chaosWanted, coinsWanted, loaded, purchase } from '@conductor/plans/lib/magic-way';
import { inYanilleLand } from '@conductor/plans/lib/sail';

/** A death at the Knights takes what is carried: about 1,000 ticks of it at most, for 30 ticks at the bank. */
const BANK_FROM = 20_000;

export default freshKnights(coinsWanted, 'rune-coins', {
    chaos: chaosWanted,
    bankFrom: BANK_FROM,
    // begun again at the Guild with the runes half bought: the coins left are what counts, not the way back for a few more
    over: v => loaded(v) || (inYanilleLand(v) && !purchase(v).short),
});
