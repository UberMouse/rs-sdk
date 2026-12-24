// After a death to another player the bot wakes in Lumbridge, which has no bank, at 1 Hitpoint (death.rs2) and with three things.
// Resting there to half its Hitpoints takes up to 4,900 ticks; the food is at the nearest bank.
import { findFood } from '@conductor/lib/interrupts';
import { foodOf } from '@conductor/lib/food';
import { NEAR_RESPAWN, RESPAWN } from '@conductor/lib/deaths';
import { phase, type Phase, type PlanDef, type PlanNeed, type PlanView } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';

/** Under this share of its Hitpoints the walk to the bank and the food pay well over the rest. */
const BELOW = 0.25;

/** `healAtBank` of a plan that eats up only from so low, with this food left for its own phases. */
export const healsAfterDeath = (leave: PlanNeed[]): NonNullable<PlanDef['healAtBank']> => ({ below: BELOW, leave });
/** So many fish sure to heal `minHeal`. */
export const fishLeft = (minHeal: number, count: number): PlanNeed => ({ item: foodOf(minHeal), count });

const mauled = (v: PlanView) =>
    v.hp.current < v.hp.max * BELOW && v.within({ ...RESPAWN, radius: NEAR_RESPAWN }) && !findFood(v.state);

/** To the nearest bank, moving nothing: seen open, `healAtBank` does the rest. Goes first of the phases on the mainland. */
export const toHeal: Phase = phase(
    bank,
    (v: PlanView) => ({ toRead: true, depositAllExcept: v.state.inventory.map(i => i.name) }),
    { name: 'to-heal', when: v => mauled(v) && v.bank(foodOf()) !== 0, onFail: 'continue', maxFails: 2 },
);
