// The ghasts' arrows, bought at Lowe's and banked at Varrock East: Iron for Ranged 40 to 50, where the Shortbow shoots
// nothing better, and 600 Steel or Mithril for 50 to 99 (c5time5 lost 570 of them).
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { owned } from '@conductor/plans/lib/ironman';
import { stockPlan } from '@conductor/plans/lib/stock';
import { IRON_ARROW, MITHRIL_ARROW, STEEL_ARROW } from '@conductor/plans/lib/named';

export const GHAST_STEEL = 600;
/** Two runs lost 62 and 15 of them. */
export const GHAST_IRON = 150;

/** In the quiver, the pack and the bank. */
const have = (v: PlanView, item: string) => owned(v, item) + v.worn(item);
const ironWanted = (v: PlanView) => (v.level('Ranged') >= 50 ? 0 : GHAST_IRON);
/** Mithril owned is shot in place of as much Steel. */
const steelWanted = (v: PlanView) => Math.max(0, GHAST_STEEL - have(v, MITHRIL_ARROW));

export const ghastArrowsOwned = (v: PlanView) =>
    have(v, IRON_ARROW) >= ironWanted(v) && have(v, STEEL_ARROW) >= steelWanted(v);

const LOWE = { npc: 'Lowe', at: { x: 3232, z: 3423 }, stackable: true };
/** The stock plan counts the pack and the bank: what the quiver holds comes off the count. */
const less = (v: PlanView, item: string, count: number) => Math.max(0, count - v.worn(item));

export default stockPlan(
    'ghast-arrows',
    `Bank arrows for the ghasts from Lowe in Varrock: ${GHAST_IRON} Iron below Ranged 50, ${GHAST_STEEL} Steel (less the Mithril owned)`,
    [
        // 3 coins and 1% of base more for each sold
        { ...LOWE, item: IRON_ARROW, count: v => less(v, IRON_ARROW, ironWanted(v)), stock: 1500, price: 10 },
        // 12 and 1% of base more for each sold
        { ...LOWE, item: STEEL_ARROW, count: v => less(v, STEEL_ARROW, steelWanted(v)), stock: 200, price: 60 },
    ],
    place('bank:varrock-east-bank').area(3),
);
