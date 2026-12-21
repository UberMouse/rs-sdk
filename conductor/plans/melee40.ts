// Attack and Defence 40 on the Falador farm cows (targetRange visible), Mithril scimitar from Zeke (Al Kharid).
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { at, bankAt, buy, one, stairs, walk } from '@conductor/plans/lib/phases';
import { nearSpot, wears } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

const farm = { x: 3027, z: 3307, radius: 22 };
const hasScim = (v: PlanView) => v.inv('Mithril scimitar') > 0 || wears(v, /^mithril scimitar$/i);
const atFarm = (v: PlanView) => nearSpot(v, farm, 30, 0);
const done = (v: PlanView) => v.level('Attack') >= 40 && v.level('Defence') >= 40;

export default definePlan({
    name: 'melee40',
    method: 'cows-falador-farm',
    description: 'Attack then Defence to 40 on Falador farm cows with a Mithril scimitar',
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    until: done,
    phases: [
        phase(
            combat,
            {
                target: 'Cow',
                skill: 'Attack',
                weapon: 'Mithril scimitar',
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
                weapon: 'Mithril scimitar',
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
            one('Mithril scimitar'),
            v => !hasScim(v) && v.runs('bank-start') > 0 && v.state.player?.level === 0 && v.inv('Coins') >= 1040,
        ),
        stairs(
            'descend',
            '^Staircase$',
            '^Climb-down$',
            at(2475, 3401, 2, 1),
            v => v.runs('bank-start') > 0 && v.state.player?.level === 1,
        ),
        bankAt(
            'bank-start',
            place('bank:gnome-stronghold-bank').area(4),
            { keep: [], take: [{ item: 'Coins', count: 2000 }] },
            v => v.runs('bank-start') === 0,
        ),
    ],
});
