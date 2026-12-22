// A Body talisman for the Runecraft loop, dropped by the Guards of East Ardougne.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { orShark, upTo } from '@conductor/plans/lib/phases';
import { foodCount, MELEE_WEAPONS } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';

const TALISMAN = 'Body talisman';
const FOOD = ['Tuna', 'Swordfish', 'Salmon', 'Shark'];
const food = (v: PlanView) => foodCount(v, FOOD);
/** A staff left worn (knight-coins' alching) with no melee weapon carried: combat would fight with the staff. */
const staffOnly = (v: PlanView) => v.worn(/staff/i) > 0 && foodCount(v, MELEE_WEAPONS) === 0;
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
        // combat wields a carried weapon over a staff in hand, so taking it is enough
        phase(
            bank,
            v => ({
                area: place('bank:ardougne-south-bank').area(5),
                depositAllExcept: ['Coins', ...MELEE_WEAPONS],
                withdraw: [upTo('Tuna', 10), ...orShark('Swordfish', 4), ...(staffOnly(v) ? WEAPON : [])],
            }),
            { name: 'bank', when: v => food(v) < 3 || (staffOnly(v) && v.runs('bank') === 0) },
        ),
        phase(
            combat,
            {
                target: 'Guard',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2659, z: 3308, radius: 26 },
                food: FOOD,
                eatBelow: 0.6,
                minFood: 3,
                loot: [TALISMAN],
                respawnWaitTicks: 200,
            },
            { name: 'guards', when: v => food(v) >= 3, until: v => v.inv(TALISMAN) > 0, onFail: 'retry', maxFails: 3 },
        ),
    ],
});
