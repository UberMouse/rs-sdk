// The coins for the runes from Magic 66 to 99, from the Knights of Ardougne, and Chaos runes from the Paladins where an emptied
// shelf makes them dearer: how many of each the Magic Guild's shelf as last seen says, or a usual one before anybody has
// looked (plans/lib/magic-way.ts).
import { freshKnights } from '@conductor/plans/fresh-knights';
import { chaosWanted, coinsWanted, loaded, purchase } from '@conductor/plans/lib/magic-way';
import type { PlanView } from '@conductor/lib/plan';
import { deck, inArdougne, inYanilleLand } from '@conductor/plans/lib/sail';

/** A death at the Knights takes what is carried: about 1,000 ticks of it at most, for 30 ticks at the bank. */
const BANK_FROM = 20_000;

/** Upstairs west of here is the castle, east of it a ship's deck. */
const CASTLE_EAST = 2670;
/** Not over before the ships are behind it, their decks too: after a death with the coins in the bank the pack has no fare. */
const wanted = (v: PlanView) =>
    (inArdougne(v) && !(deck(v) && v.x > CASTLE_EAST)) || inYanilleLand(v)
        ? coinsWanted(v)
        : Math.max(coinsWanted(v), v.coins + 1);

export default freshKnights(wanted, 'rune-coins', {
    chaos: chaosWanted,
    bankFrom: BANK_FROM,
    // begun again at the Guild with the runes half bought: the coins left are what counts, not the way back for a few more
    over: v => loaded(v) || (inYanilleLand(v) && !purchase(v).short),
});
