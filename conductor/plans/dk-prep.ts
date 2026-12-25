// Dusty-key prep (the fresh Iron Man route, before dusty-key): take the Dramen staff off, bank it, hold the best
// weapon of Attack 60 and food.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { fishHealing, packHp, takeFish } from '@conductor/lib/food';
import { against, armourFor, STRONG } from '@conductor/plans/lib/weapon';
import { F, roomToUndress, unequipAll, walk } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';

/** Less HP of fish than this held sends the prep to the bank (lib/food.ts; 8 Swordfish heal 112). */
const DK_MIN_HP = 100;
/** Fish the bank trip takes, strongest first. */
const DK_FISH = 12;
/** Sure bites only for the guard's fight: no kebabs (lib/food.ts). */
const DK_FOOD = fishHealing(1);

const WEAPON = against('jailer', { rested: true, where: STRONG });
const ARMOUR = armourFor('jailer', ['body', 'legs']);
const staffWorn = (v: PlanView) => v.worn('Dramen staff') > 0;
const hasSword = (v: PlanView) => v.held(WEAPON) > 0;
/** Zanaris (wiki/world/areas.ts): other places underground, Taverley Dungeon among them, cannot walk to its bank. */
const inZanaris = (v: PlanView) => v.x >= 3136 && v.x <= 3263 && v.z >= 9472 && v.z <= 9599;
/** The Zanaris bank in Zanaris; elsewhere the nearest (with the staff off, Zanaris may be out of reach). */
const nearBank = (v: PlanView) => (inZanaris(v) ? { x: 3153, z: 9578, radius: 4 } : undefined);
/** What stays in the pack at the bank. */
const KIT = [WEAPON, ...ARMOUR];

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
    description: `Dusty key prep: staff banked, a melee weapon of Attack 60 and fish healing at least ${DK_MIN_HP} HP held (${DK_FISH} taken, strongest first); done at once with the Jail or Dusty key held.`,
    until: dkReady,
    progress: v => [staffWorn(v), packHp(v, DK_FOOD), v.inv('Dramen staff'), hasSword(v)].join('|'),
    phases: [
        // Inside the Zanaris market no bank is reachable: step out through the (free) door first.
        walk(
            'leave-market',
            { x: 3212, z: 9551 },
            v => inZanaris(v) && v.x > 3238,
            { onFail: 'retry', maxFails: 3 },
            { tolerance: 3 },
        ),
        roomToUndress(
            'staff-room',
            v => ({ area: nearBank(v), keep: KIT }),
            staffWorn,
            F(3),
            () => 1,
        ),
        unequipAll('strip-staff', v => staffWorn(v), { onFail: 'retry', maxFails: 2 }),
        phase(
            bank,
            v => ({
                area: nearBank(v),
                depositAllExcept: KIT,
                withdraw: [WEAPON, ...takeFish(v, DK_FISH, { minHeal: 1 })],
            }),
            { name: 'bank-staff', when: v => !staffWorn(v) && (packHp(v, DK_FOOD) < DK_MIN_HP || !hasSword(v)) },
        ),
    ],
});
