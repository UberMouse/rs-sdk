// A Body talisman for the Runecraft loop, dropped by the Guards of East Ardougne.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { orShark, upTo } from '@conductor/plans/lib/phases';
import { bestWeapon, foodCount, MELEE_WEAPONS } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';

const TALISMAN = 'Body talisman';
const FOOD = ['Tuna', 'Swordfish', 'Salmon', 'Shark'];
const food = (v: PlanView) => foodCount(v, FOOD);
/** No melee weapon worn or carried: a leg before took everything off, or left a staff in the hand. */
const unarmed = (v: PlanView) => bestWeapon(v) === undefined;
/** One weapon, the best the bank holds: the entries share a total of one. */
const WEAPON = MELEE_WEAPONS.map(w => ({ ...upTo(w, 1), fillTo: { items: MELEE_WEAPONS, count: 1 } }));

export default definePlan({
    name: 'body-talisman',
    description: 'Kill Ardougne Guards until one drops a Body talisman',
    until: v => v.inv(TALISMAN) > 0,
    progress: v => v.state.skills.find(s => s.name === 'Strength')?.experience ?? 0,
    requires: { 'combat level 60+': v => (v.state.player?.combatLevel ?? 0) >= 60 },
    bankNeeds: [{ item: /^(Tuna|Swordfish|Shark)$/, count: 3, label: 'Tuna, Swordfish or Shark' }],
    phases: [
        phase(
            bank,
            v => ({
                area: place('bank:ardougne-south-bank').area(5),
                depositAllExcept: ['Coins', ...MELEE_WEAPONS],
                withdraw: [upTo('Tuna', 10), ...orShark('Swordfish', 4), ...(unarmed(v) ? WEAPON : [])],
            }),
            { name: 'bank', when: v => food(v) < 3 || (unarmed(v) && v.runs('bank') === 0) },
        ),
        phase(
            combat,
            v => ({
                target: 'Guard',
                skill: 'Strength' as const,
                weapon: bestWeapon(v),
                allowMaxed: true,
                area: { x: 2659, z: 3308, radius: 26 },
                food: FOOD,
                eatBelow: 0.6,
                minFood: 3,
                loot: [TALISMAN],
                respawnWaitTicks: 200,
            }),
            {
                name: 'guards',
                obtains: [TALISMAN],
                when: v => food(v) >= 3,
                until: v => v.inv(TALISMAN) > 0,
                onFail: 'retry',
                maxFails: 3,
            },
        ),
    ],
});
