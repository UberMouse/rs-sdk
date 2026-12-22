// The Iron Man's coins before part 4: the Waterfall armour, the yew visit's runes, the arrow parts and part 4's other
// buys, when the opening left less. test/routes-ironman-ledger.test.ts holds the sum; what is over lowers part 5's top-up
// (knight-coins) by as much.
import { knightCoins } from '@conductor/plans/knight-coins';

export const OPENING_COINS = 90_000;

export default knightCoins(OPENING_COINS, 'knight-coins-opening');
