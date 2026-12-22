// The fresh Iron Man's Bone Yard, short of 99 by what Slayer's kills bury for it later; part 8 ends Prayer there if that
// falls short. See plans/bone-yard-prayer.ts.
import { boneYard } from '@conductor/plans/bone-yard-prayer';
import { xpOf } from '@conductor/plans/lib/ironman';
import type { PlanView } from '@conductor/lib/plan';

export const IRONMAN_PRAYER_XP = 938_000;
export const boneYardDone = (v: PlanView) => v.level('Prayer') >= 99 || xpOf(v, 'Prayer') >= IRONMAN_PRAYER_XP;

export default boneYard('bone-yard-ironman', boneYardDone);
