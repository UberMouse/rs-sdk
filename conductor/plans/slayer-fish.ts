// The fish of the record route to Slayer 99 (routes/skill-slayer.ts): harpooned at Catherby after fly-85, until the bank holds the
// sure bites Merlin's Crystal, Holy Grail and Lost City ask for, and enough of the rest for the Paladins and the first Slayer
// tasks, whose monsters hit too hard for kebabs while the Hitpoints are low (lib/slayer/rules.ts `sureOnly`).
import { bankHp, fishHealing } from '@conductor/lib/food';
import { definePlan, type PlanView } from '@conductor/lib/plan';
import { foodStock } from '@conductor/plans/food-stock';

/** What the quests count as food (PLAIN_FOOD, lost-city.ts): a Swordfish's bite at the least. */
const STRONG = fishHealing(14);
/** Lost City takes 22, Merlin's Crystal and the Grail ate 10 of the reference run's (c6fresh2), the Jailer up to 12. */
export const STRONG_FISH = 45;
/** Hitpoints of every banked fish healing 10 or more: Swordfish and Tuna come about one to one, so STRONG_FISH is met about here too. */
const FISH_HP = 1_000;

export const strongBanked = (v: PlanView) => STRONG.reduce((n, f) => n + (v.bank(f) ?? 0), 0);

export const strongHeld = (v: PlanView) => STRONG.reduce((n, f) => n + v.inv(f), 0);

const stock = foodStock(FISH_HP, 'slayer-fish', v => bankHp(v, fishHealing(10)), 'fish healing 10 or more', {
    what: `${STRONG_FISH} of them heal 14 or more`,
    met: v => strongBanked(v) >= STRONG_FISH,
});

export default definePlan({
    ...stock,
    // each load banked is a step on, also when its coins and strongest kinds stay as they were
    progress: (v: PlanView) => bankHp(v, fishHealing(10)),
});
