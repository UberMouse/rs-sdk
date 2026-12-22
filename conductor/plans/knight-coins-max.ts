// The coins the fresh Iron Man's Magic, Herblore and Slayer parts spend (rune pickaxe, guild runes, Slayer gear and
// boat fares): knight-coins to this many banked.
import { knightCoins } from '@conductor/plans/knight-coins';

export const MAX_COINS = 260_000;

export default knightCoins(MAX_COINS, 'knight-coins-max');
