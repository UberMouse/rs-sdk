// Attack and Defence 40 on the Falador farm cows (targetRange visible), Steel scimitar (400 gp) from Zeke (Al Kharid).
// Starts in Al Kharid with thieving-40's coins. Steel, not Mithril (1,040 gp): measured from the same save,
// 1,187 ticks against 1,473, because the Mithril's warrior-coins phase (406 ticks) costs more than its faster kills save.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { buy, one, walk } from '@conductor/plans/lib/phases';
import { nearSpot, wears } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import thieving from '@conductor/tasks/thieving';

const farm = { x: 3027, z: 3307, radius: 22 };
const hasScim = (v: PlanView) => v.inv('Steel scimitar') > 0 || wears(v, /^steel scimitar$/i);
const atFarm = (v: PlanView) => nearSpot(v, farm, 30, 0);
const done = (v: PlanView) => v.level('Attack') >= 40 && v.level('Defence') >= 40;

export default definePlan({
    name: 'melee40',
    method: 'cows-falador-farm',
    description: 'Attack then Defence to 40 on Falador farm cows with a Steel scimitar bought from Zeke (Al Kharid)',
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    until: done,
    // What thieving-40 can leave in a full pack beside its food: Zeke's scimitar needs a slot.
    expendable: ['Raw shrimps', 'Raw anchovies'],
    phases: [
        phase(
            combat,
            {
                target: 'Cow',
                skill: 'Attack',
                weapon: 'Steel scimitar',
                shield: 'Wooden shield',
                targetRange: 'visible',
                area: farm,
                respawnWaitTicks: 30,
            },
            {
                name: 'fight-attack',
                when: v => hasScim(v) && atFarm(v) && v.level('Attack') < 40,
                until: v => v.level('Attack') >= 40,
            },
        ),
        phase(
            combat,
            {
                target: 'Cow',
                skill: 'Defence',
                weapon: 'Steel scimitar',
                shield: 'Wooden shield',
                targetRange: 'visible',
                area: farm,
                respawnWaitTicks: 30,
            },
            {
                name: 'fight-defence',
                when: v => hasScim(v) && atFarm(v) && v.level('Attack') >= 40 && v.level('Defence') < 40,
            },
        ),
        walk('to-farm', { x: 3027, z: 3307 }, v => hasScim(v) && v.state.player?.level === 0 && !atFarm(v), undefined, {
            tolerance: 6,
        }),
        buy(
            'scimitar',
            'Zeke',
            { x: 3288, z: 3190 },
            one('Steel scimitar'),
            v => !hasScim(v) && v.inv('Coins') >= 400,
            {
                obtains: ['Steel scimitar'],
            },
        ),
        phase(
            thieving,
            { npc: 'Al-Kharid warrior', area: { x: 3292, z: 3172, radius: 11 }, food: ['Shrimps', 'Bread'] },
            {
                name: 'coins',
                when: v => !hasScim(v) && v.inv('Coins') < 400,
                until: v => v.inv('Coins') >= 420,
            },
        ),
    ],
});
