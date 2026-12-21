// Strength on Edgeville Dungeon hill giants: bank at Varrock West, buy Mithril scimitar at Zeke (Al Kharid),
// walk (avoiding the stone circle) to Edgeville, down the trapdoor, fight with burying; restock fish at Edgeville bank.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { bankAt, buy, one, upTo, walk } from '@conductor/plans/lib/phases';
import { foodCount, pz, wears } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

const giants = { x: 3107, z: 9834, radius: 12 };
const edgeBank = { x: 3094, z: 3492, radius: 3 };
const food = ['Salmon', 'Trout'];
const MIN_FOOD = 4;
const foodN = (v: PlanView) => foodCount(v, food);
const hasScim = (v: PlanView) => v.inv('Mithril scimitar') > 0 || wears(v, /^mithril scimitar$/i);
const below = (v: PlanView) => pz(v) > 9000;

export default definePlan({
    name: 'hill-giants',
    method: 'hill-giants-edgeville',
    description: 'Strength on Edgeville Dungeon hill giants with a Mithril scimitar, burying big bones',
    // Checked only without a scimitar (the errand's bank trip: coins for Zeke's, the shield, fish; default stock is bought,
    // not declared). With one held the plan is resumed and the restock phase fetches fish as it goes.
    bankNeeds: [
        { item: 'Coins', count: 1600 },
        { item: 'Iron kiteshield' },
        { item: /^(Salmon|Trout)$/i, count: MIN_FOOD, label: 'Salmon or Trout' },
    ],
    needsUnless: hasScim,
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    phases: [
        // the errand first: with no scimitar held, nothing below applies (each of those `when`s needs one)
        bankAt(
            'bank-west',
            undefined,
            {
                keep: [],
                take: [{ item: 'Coins', count: 1600 }, upTo('Salmon', 9), upTo('Trout', 9), ...one('Iron kiteshield')],
            },
            v => !hasScim(v) && v.runs('bank-west') === 0,
        ),
        buy(
            'scimitar',
            'Zeke',
            { x: 3288, z: 3190 },
            one('Mithril scimitar'),
            v => !hasScim(v) && v.runs('bank-west') > 0 && v.inv('Coins') >= 1040,
        ),
        phase(
            combat,
            {
                target: 'Hill giant',
                skill: 'Strength',
                weapon: 'Mithril scimitar',
                shield: 'Iron kiteshield',
                food,
                eatBelow: 0.5,
                buryBones: true,
                area: giants,
            },
            { name: 'fight', when: v => hasScim(v) && foodN(v) >= MIN_FOOD && below(v) },
        ),
        bankAt(
            'restock',
            edgeBank,
            { keep: ['Coins'], take: [upTo('Salmon', 9), upTo('Trout', 9)] },
            v => hasScim(v) && foodN(v) < MIN_FOOD,
        ),
        walk('to-giants', { x: 3107, z: 9834 }, v => hasScim(v) && foodN(v) >= MIN_FOOD && !below(v), undefined, {
            tolerance: 6,
            waypoints: [
                { x: 3300, z: 3315 },
                { x: 3260, z: 3335 },
                { x: 3260, z: 3400 },
                { x: 3200, z: 3430 },
                { x: 3100, z: 3440 },
            ],
        }),
    ],
});
