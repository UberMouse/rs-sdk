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
const south = (v: PlanView) => {
    const p = v.state.player;
    return !!p && p.worldX > 3150 && p.worldZ < 3400;
};
const below = (v: PlanView) => pz(v) > 9000;
// fight-attack and fight-defence differ only in the trained skill.
const giantFight = (skill: 'Attack' | 'Defence') => ({
    target: 'Hill giant',
    skill,
    weapon: 'Mithril scimitar',
    shield: 'Iron kiteshield',
    food,
    eatBelow: 0.5,
    buryBones: true,
    area: giants,
});
const GIANTS_AT = { x: 3107, z: 9834 };

export default definePlan({
    name: 'giants-att-def',
    method: 'hill-giants-edgeville',
    description:
        'Attack 70 then Defence 70 on Edgeville Dungeon hill giants with a Mithril scimitar, burying big bones',
    // Checked only without a scimitar (the errand's bank trip: coins for Zeke's, the shield, fish; default stock is bought,
    // not declared). With one held the plan is resumed and the restock phase fetches fish as it goes.
    bankNeeds: [
        { item: 'Coins', count: 1600 },
        { item: 'Iron kiteshield' },
        { item: /^(Salmon|Trout)$/i, count: MIN_FOOD, label: 'Salmon or Trout' },
    ],
    needsUnless: hasScim,
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    until: v => v.level('Attack') >= 70 && v.level('Defence') >= 70,
    phases: [
        // the errand first: with no scimitar held, nothing below applies (each of those `when`s needs one)
        bankAt(
            'bank-west',
            undefined,
            {
                keep: [],
                take: [
                    { item: 'Coins', count: 1600 },
                    upTo('Salmon', 12),
                    upTo('Trout', 12),
                    ...one('Iron kiteshield'),
                ],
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
        phase(combat, giantFight('Attack'), {
            name: 'fight-attack',
            when: v => hasScim(v) && foodN(v) >= MIN_FOOD && below(v) && v.level('Attack') < 70,
            until: v => v.level('Attack') >= 70,
            onFail: 'continue',
        }),
        phase(combat, giantFight('Defence'), {
            name: 'fight-defence',
            when: v =>
                hasScim(v) && foodN(v) >= MIN_FOOD && below(v) && v.level('Attack') >= 70 && v.level('Defence') < 70,
            onFail: 'continue',
        }),
        bankAt(
            'restock',
            edgeBank,
            { keep: ['Coins'], take: [upTo('Salmon', 12), upTo('Trout', 12)] },
            v => hasScim(v) && foodN(v) < MIN_FOOD,
        ),
        walk(
            'to-giants-south',
            GIANTS_AT,
            v => hasScim(v) && foodN(v) >= MIN_FOOD && !below(v) && south(v),
            undefined,
            {
                tolerance: 6,
                waypoints: [
                    { x: 3300, z: 3315 },
                    { x: 3260, z: 3335 },
                    { x: 3260, z: 3400 },
                    { x: 3200, z: 3430 },
                    { x: 3100, z: 3440 },
                ],
            },
        ),
        walk('to-giants', GIANTS_AT, v => hasScim(v) && foodN(v) >= MIN_FOOD && !below(v), undefined, { tolerance: 6 }),
    ],
});
