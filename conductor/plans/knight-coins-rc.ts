// The Iron Man's Runecraft runes, when what the yews and the part 5 knights left does not cover them at an emptied shelf:
// knight-coins to what is short of that and of the later legs' coins, and MARGIN over. The whole of it, with no rune held, is
// 44,448 (25,649 at a full shelf's price); the Magic Guild visits before this one mostly leave a few thousand to steal, if any.
import type { PlanView } from '@conductor/lib/plan';
import { rcVisitCoins } from '@conductor/plans/guild-runes-rc';
import { knightCoins } from '@conductor/plans/knight-coins';

/** Four Law runes at an emptied shelf: what the walks to the Knights and on to the Guild may cast, and the runes with them. */
const MARGIN = 1_000;

/** The coins the leg is over with (routes/ironman-9-runecraft.ts), pack and bank. */
export const rcCoins = (v: PlanView): number => rcVisitCoins(v) + v.purse.keep;

export default knightCoins(v => rcCoins(v) + MARGIN, 'knight-coins-rc');
