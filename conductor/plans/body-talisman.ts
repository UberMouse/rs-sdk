// A Body talisman for the Runecraft loop, dropped by the Guards of East Ardougne.
import { FOODS, leastFood } from '@conductor/lib/food';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { foodCount } from '@conductor/plans/lib/view';
import { against } from '@conductor/plans/lib/weapon';
import bank from '@conductor/tasks/bank';
import { attackPrayers } from '@conductor/lib/attack-prayers';
import combat from '@conductor/tasks/combat';

const TALISMAN = 'Body talisman';
const FOOD = [...FOODS];
const WEAPON = against('ardougne_guard');
const food = (v: PlanView) => foodCount(v, FOOD);
/** No melee weapon worn or carried: a leg before took everything off, or left a staff in the hand. */
const unarmed = (v: PlanView) => v.held(WEAPON) === 0;

export default definePlan({
    name: 'body-talisman',
    description: 'Kill Ardougne Guards until one drops a Body talisman',
    until: v => v.inv(TALISMAN) > 0,
    progress: v => v.state.skills.find(s => s.name === 'Strength')?.experience ?? 0,
    requires: { 'combat level 60+': v => (v.state.player?.combatLevel ?? 0) >= 60 },
    bankNeeds: [{ item: leastFood(10), count: 3 }],
    phases: [
        phase(
            bank,
            {
                area: place('bank:ardougne-south-bank').area(5),
                depositAllExcept: ['Coins', WEAPON],
                withdraw: [{ fill: leastFood(10), count: 14 }, WEAPON],
            },
            { name: 'bank', when: v => food(v) < 3 || (unarmed(v) && v.runs('bank') === 0) },
        ),
        phase(
            combat,
            v => ({
                target: 'Guard',
                skill: 'Strength' as const,
                weapon: v.held(WEAPON) > 0 ? WEAPON : undefined,
                allowMaxed: true,
                area: { x: 2659, z: 3308, radius: 26 },
                food: FOOD,
                eatBelow: 0.6,
                minFood: 3,
                loot: [TALISMAN],
                respawnWaitTicks: 200,
                ...attackPrayers(v),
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
