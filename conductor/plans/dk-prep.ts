// Dusty-key prep (the fresh Iron Man route, before dusty-key): take the Dramen staff off, bank it, hold the Dragon
// longsword and food.
import { MELEE_WEAPON } from '@conductor/plans/lib/ironman';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { fishHealing, packHp, takeFish } from '@conductor/lib/food';
import { unequipAll, walk } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';

/** Less HP of fish than this held sends the prep to the bank (lib/food.ts; 8 Swordfish heal 112). */
const DK_MIN_HP = 100;
/** Fish the bank trip takes, strongest first. */
const DK_FISH = 12;
/** Sure bites only for the guard's fight: no kebabs (lib/food.ts). */
const DK_FOOD = fishHealing(1);

const staffWorn = (v: PlanView) => v.worn('Dramen staff') > 0;
const hasSword = (v: PlanView) => v.held(MELEE_WEAPON.name) > 0;
/** Zanaris (wiki/world/areas.ts): other places underground, Taverley Dungeon among them, cannot walk to its bank. */
const inZanaris = (v: PlanView) => v.x >= 3136 && v.x <= 3263 && v.z >= 9472 && v.z <= 9599;

/**
 * The plan's end, and the route's `until` for this prep: set up for the Jailer, or past needing to be (with the Jail key
 * or the Dusty key held no fight is left, and a bank trip would deposit the Jail key).
 */
export const dkReady = (v: PlanView): boolean =>
    v.inv('Dusty key') > 0 ||
    v.inv('Jail key') > 0 ||
    (!staffWorn(v) && packHp(v, DK_FOOD) >= DK_MIN_HP && hasSword(v));

export default definePlan({
    name: 'dk-prep',
    description: `Dusty key prep: staff banked, ${MELEE_WEAPON.name} and fish healing at least ${DK_MIN_HP} HP held (${DK_FISH} taken, strongest first); done at once with the Jail or Dusty key held.`,
    until: dkReady,
    progress: v => [staffWorn(v), packHp(v, DK_FOOD), v.inv('Dramen staff'), hasSword(v)].join('|'),
    phases: [
        // Inside the Zanaris market no bank is reachable: step out through the (free) door first.
        walk('leave-market', { x: 3212, z: 9551 }, v => inZanaris(v) && v.x > 3238, { maxFails: 3 }, { tolerance: 3 }),
        unequipAll('strip-staff', v => staffWorn(v), { maxFails: 2 }),
        phase(
            bank,
            v => ({
                // the Zanaris bank in Zanaris; elsewhere the nearest (the staff is off, Zanaris may be out of reach)
                area: inZanaris(v) ? { x: 3153, z: 9578, radius: 4 } : undefined,
                depositAllExcept: [MELEE_WEAPON.name, 'Mithril platebody', 'Mithril platelegs'],
                withdraw: [
                    {
                        item: MELEE_WEAPON.name,
                        count: 1,
                        upTo: true,
                        fillTo: { items: [MELEE_WEAPON.name], count: 1 },
                    },
                    ...takeFish(v, DK_FISH, { minHeal: 1 }),
                ],
            }),
            { name: 'bank-staff', when: v => !staffWorn(v) && (packHp(v, DK_FOOD) < DK_MIN_HP || !hasSword(v)) },
        ),
    ],
});
