// The coins for the Nature runes, from the Knights of Ardougne on the way from Falador to Yanille: the same plan as the
// first coins, begun with the Hitpoints of Magic 66 and the Thieving of the first stop.
import { freshKnights } from '@conductor/plans/fresh-knights';

/** With the platebodies' 1,680 a load on top, about what 870 Natures from one shelf cost. */
export const NATURE_COINS = 30_000;

export default freshKnights(NATURE_COINS, 'market-coins');
