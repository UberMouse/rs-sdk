// The Iron Man's coins before part 4: the yew visit's runes and part 4's other buys, when the
// opening left less. test/routes-ironman-ledger.test.ts holds the sum.
import { knightCoins } from '@conductor/plans/knight-coins';

export const OPENING_COINS = 53_000;

export default knightCoins(OPENING_COINS, 'knight-coins-opening');
