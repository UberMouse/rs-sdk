// The coins for the Nature runes, from the Knights of Ardougne: the same plan as the first coins, begun with the Hitpoints of
// Magic 66 and the Thieving of the first stop. How many the shelf's count says (plans/lib/nature-shelf.ts); none are earned for
// one that does not reach Magic 99.
import { freshKnights } from '@conductor/plans/fresh-knights';
import { natureCoins, shortShelf } from '@conductor/plans/lib/nature-shelf';

export default freshKnights(natureCoins, 'market-coins', { deadEnds: { 'short-shelf': shortShelf } });
