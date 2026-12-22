// The coins the fresh Iron Man's Runecraft runes cost: knight-coins to this many banked. 674 Law runes from a full
// store cost about 120k (the first 200 15,880, the next 200 31,880, then 210 and up each), Water and Air the rest.
import { knightCoins } from '@conductor/plans/knight-coins';

export const RC_COINS = 160_000;

export default knightCoins(RC_COINS, 'knight-coins-rc');
