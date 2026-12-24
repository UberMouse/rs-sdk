// goutweed-potions up to where the herbs Slayer drops take over: the route brews those after the block (part 9's
// herblore-99), so a herb that lies there for nothing replaces one that costs 33 ticks to steal. It comes before Slayer
// for the block's Super attack potions, and stops at the bank with the pack put away.
import { definePlan, type PlanView } from '@conductor/lib/plan';
import { MAX_XP } from '@conductor/lib/xp';
import goutweedPotions from '@conductor/plans/goutweed-potions';
import { xpInHand } from '@conductor/plans/lib/goutweed-brewing';
import { choosing, midTrip } from '@conductor/plans/lib/goutweed-trips';
import { herbloreDone } from '@conductor/plans/lib/ironman';

/**
 * Herblore XP the drops of Slayer 1 to 99 brew into: about 69 herbs at 1,284 each (81 fall, 85% picked up) and 5 White
 * berries on cadantine. The 16 Limpwurt roots go into the block's Super strength, on Kwuarm that `xpInHand` counts.
 * From 1.8M Slayer XP of recordings (c5time5 and conductor5, 2026-12-22: 147 herbs, 34 roots, 10 berries), which the
 * drop tables times the kills bear out. Fewer drops cost a goutweed trip or two at the end, at the price they have here.
 */
export const SLAYER_HERB_XP = 110_000;
/** The XP in hand and Slayer's drops reach 99. */
const enough = (v: PlanView) => xpInHand(v) >= MAX_XP - SLAYER_HERB_XP;
/** Nothing is left to do before the Slayer block, or it is under way: a resume does not go back for herbs. */
export const leftToSlayer = (v: PlanView) =>
    // a trip under way is finished first
    herbloreDone(v) || v.level('Slayer') >= 2 || (!midTrip(v) && enough(v));

export default definePlan({
    ...goutweedPotions,
    name: 'goutweed-potions-slayer',
    description: `goutweed-potions, stopped ${SLAYER_HERB_XP / 1000}k XP short of Herblore 99 for the herbs Slayer drops.`,
    until: (v: PlanView) => herbloreDone(v) || (choosing(v) && enough(v)),
});
