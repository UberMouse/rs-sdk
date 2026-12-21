// Draynor bank (stash tools/logs) -> travel to Gnome course -> laps to 52 -> travel to Edgeville, bank swordfish/tuna -> Wilderness course laps to 99.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt, upTo, walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import agility from '@conductor/tasks/agility';

const FOOD = /^(swordfish|tuna)$/i;
const DOOR = { x: 2998, z: 3915 };
const EDGEVILLE = { x: 3094, z: 3492 };
const food = (v: PlanView) => v.inv(FOOD);
const pos = (v: PlanView) => v.state.player;
const atGnome = (v: PlanView) => nearSpot(v, { x: 2474, z: 3436 }, 40);
const atWild = (v: PlanView) => {
    const p = pos(v);
    return !!p && p.worldZ >= 3880 && p.worldX >= 2985 && p.worldX <= 3012;
};
const inWild = (v: PlanView) => {
    const p = pos(v);
    return !!p && p.worldZ > 3523;
};
const nearEdge = (v: PlanView) => nearSpot(v, EDGEVILLE, 15);
const low = (v: PlanView) => v.level('Agility') < 52;

export default definePlan({
    name: 'agility-99',
    bankNeeds: [
        { item: /^(swordfish|tuna)$/i, count: 12, label: 'Swordfish or Tuna (12 covered the Wilderness laps 52-99)' },
    ],
    description:
        'Agility 1 -> 99: gnome course to 52, then Wilderness course with swordfish/tuna, banking at Edgeville',
    until: v => v.level('Agility') >= 99,
    phases: [
        phase(
            agility,
            { course: 'wilderness', minFood: 4 },
            { name: 'wild-laps', when: v => !low(v) && atWild(v) && food(v) >= 4 },
        ),
        walk('leave', EDGEVILLE, v => !low(v) && inWild(v) && food(v) < 4, undefined, {
            wilderness: true,
            minFood: 1,
            tolerance: 6,
        }),
        walk('enter', DOOR, v => !low(v) && !inWild(v) && food(v) >= 10, undefined, {
            wilderness: true,
            minFood: 3,
            tolerance: 2,
        }),
        bankAt(
            'bank-edge',
            { x: 3094, z: 3492, radius: 5 },
            { keep: ['Swordfish', 'Tuna'], take: [upTo('Swordfish', 28)] },
            v => !low(v) && !inWild(v) && food(v) < 10 && nearEdge(v),
        ),
        walk('to-edge', EDGEVILLE, v => !low(v) && !inWild(v) && food(v) < 10 && !nearEdge(v), undefined, {
            tolerance: 4,
        }),
        phase(
            agility,
            { course: 'gnome' },
            { name: 'gnome-laps', when: v => low(v) && atGnome(v), until: v => !low(v) },
        ),
        walk('to-gnome', { x: 2474, z: 3436 }, v => low(v) && !atGnome(v) && v.runs('bank-draynor') > 0),
        bankAt(
            'bank-draynor',
            { x: 3092, z: 3243, radius: 5 },
            { keep: [] },
            v => low(v) && v.runs('bank-draynor') === 0,
        ),
    ],
});
