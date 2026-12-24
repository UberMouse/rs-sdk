// The fish of the record route to Slayer 99 (routes/skill-slayer.ts): harpooned at Catherby after fly-85, until the bank holds the
// sure bites Merlin's Crystal, Holy Grail and Lost City ask for, and enough of the rest for the Paladins and the first Slayer
// tasks, whose monsters hit too hard for kebabs while the Hitpoints are low (lib/slayer/rules.ts `sureOnly`).
import { bankHp, fishHealing } from '@conductor/lib/food';
import { definePlan, type PlanView } from '@conductor/lib/plan';
import { buy, SCARCE } from '@conductor/plans/lib/phases';
import { foodStock } from '@conductor/plans/food-stock';

/** What the quests count as food (PLAIN_FOOD, lost-city.ts): a Swordfish's bite at the least. */
const STRONG = fishHealing(14);
/** Lost City takes 22, Merlin's Crystal and the Grail ate 10 of the reference run's (c6fresh2), the Jailer up to 12. */
export const STRONG_FISH = 45;
/** Hitpoints of every banked fish healing 10 or more: Swordfish and Tuna come about one to one, so STRONG_FISH is met about here too. */
const FISH_HP = 1_000;

export const strongBanked = (v: PlanView) => STRONG.reduce((n, f) => n + (v.bank(f) ?? 0), 0);

export const strongHeld = (v: PlanView) => STRONG.reduce((n, f) => n + v.inv(f), 0);

/** What Lost City fills its pack with for the Tree spirit. */
const TREE_FISH = 22;
/** What the quests still to do eat: merlins-prep's least, the Titan's, and Lost City's pack. */
export const questFish = (v: PlanView): number =>
    v.questDone('zanaris') ? 0 : (v.questDone('arthur') ? 0 : 8) + (v.questDone('grail') ? 0 : 5) + TREE_FISH;
/** The first catch is over once Magic has eaten of it: a later one is a refill, of what a quest needs and no more. */
const refill = (v: PlanView) => v.level('Magic') > 1;

const stock = foodStock(
    v => (refill(v) ? 1 : FISH_HP),
    'slayer-fish',
    v => bankHp(v, fishHealing(10)),
    'fish healing 10 or more',
    {
        what: `${STRONG_FISH} of them, or what the quests still need, heal 14 or more`,
        met: v => strongBanked(v) >= (refill(v) ? questFish(v) : STRONG_FISH),
    },
);

/** Harry's (catherby.inv: two, one back in 400 ticks). */
const HARRY = { x: 2836, z: 3441 };
/**
 * No Harpoon is an empty shelf, waited for and tried again: food-stock's Lobsters heal 12, which none of the counts above takes, and
 * it would fish them until the leg's limit.
 */
const harpoon = buy(
    'buy-harpoon',
    'Harry',
    HARRY,
    [{ item: 'Harpoon', count: 1 }],
    v => v.runs('prep') > 0 && v.inv('Harpoon') === 0 && v.inv('Coins') >= 10,
    { obtains: ['Harpoon'] },
    SCARCE,
);
const CAGE = ['buy-pot', 'cage'];

export default definePlan({
    ...stock,
    phases: stock.phases.filter(p => !CAGE.includes(p.name)).map(p => (p.name === harpoon.name ? harpoon : p)),
    // each load banked is a step on, also when its coins and strongest kinds stay as they were
    progress: (v: PlanView) => bankHp(v, fishHealing(10)),
});
