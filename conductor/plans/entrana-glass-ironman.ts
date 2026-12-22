// The fresh Iron Man's glass: to Crafting 99 less what Nature Spirit pays in part 5 (quest_druidspirit.rs2 gives 3,000,
// at the 25x rate), so that much glass is not blown. With the quest already done it goes to 99. See plans/entrana-glass.ts.
import type { PlanView } from '@conductor/lib/plan';
import { xpForLevel } from '@conductor/lib/xp';
import { ashore, glassPlan } from '@conductor/plans/entrana-glass';
import { xpOf } from '@conductor/plans/lib/ironman';

/** Nature Spirit's reward and the 1,250 its steps give. */
export const NATURE_SPIRIT_CRAFTING = 76_250;
export const blown = (v: PlanView) =>
    v.level('crafting') >= 99 ||
    (!v.questDone('druidspirit') && xpOf(v, 'Crafting') >= xpForLevel(99) - NATURE_SPIRIT_CRAFTING);
export const ironmanGlassDone = ashore(blown);

export default glassPlan('entrana-glass-ironman', "to 99 less Nature Spirit's reward", blown);
