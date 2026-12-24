// The coins for the Nature runes, from the Knights of Ardougne: the same plan as the first coins, begun with the Hitpoints of
// Magic 66 and the Thieving of the first stop. None are earned for a shelf that does not reach Magic 99.
import { freshKnights } from '@conductor/plans/fresh-knights';
import { shortShelf } from '@conductor/plans/lib/nature-shelf';

/** With the platebodies' 1,680 a load on top, about what the runes to Magic 99 cost at one full shelf (computed). */
export const NATURE_COINS = 25_000;

export default freshKnights(NATURE_COINS, 'market-coins', { deadEnds: { 'short-shelf': shortShelf } });
