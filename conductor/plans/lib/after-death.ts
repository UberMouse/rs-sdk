// What the food of a plan that may start stripped must leave: the runner gets such a bot fit before any phase
// (lib/plan/wake.ts) and heals at a bank from this low (`healAtBank`).
import { foodOf } from '@conductor/lib/food';
import type { PlanDef, PlanNeed } from '@conductor/lib/plan';

/** Under this share of its Hitpoints the walk to the bank and the food pay well over the rest. */
const BELOW = 0.25;

/** `healAtBank` of a plan that eats up only from so low, with this food left for its own phases. */
export const healsAfterDeath = (leave: PlanNeed[]): NonNullable<PlanDef['healAtBank']> => ({ below: BELOW, leave });
/** So many fish sure to heal `minHeal`. */
export const fishLeft = (minHeal: number, count: number): PlanNeed => ({ item: foodOf(minHeal), count });
