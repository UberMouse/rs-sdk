// Prayer from the bones lying at the Wilderness Bone Yard: bone-route runs a lap of the spawns, taking and burying one
// bone at a time, with nothing carried but food; food from Edgeville bank when it runs out.
import { FOODS, leastFood } from '@conductor/lib/food';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { isInWilderness } from '@conductor/lib/wilderness';
import { bankAt, unequipAll } from '@conductor/plans/lib/phases';
import { lvl, px, pz } from '@conductor/plans/lib/view';
import boneRoute, { MIN_HITPOINTS } from '@conductor/tasks/bone-route';

const big = (x: number, z: number) => ({ x, z, item: 'Big bones' as const });
const reg = (x: number, z: number) => ({ x, z, item: 'Bones' as const });
const B1 = big(3214, 3733);
const B2 = big(3220, 3746);
const B3 = big(3226, 3745);
const B4 = big(3243, 3742);
const B5 = big(3253, 3736);
const B6 = big(3263, 3735);
/**
 * The lap, found by search over the real collision map for 3 ticks a bone plus running (49 bones, ~325 ticks):
 * the six Big bones spawns several times over, with the Bones spawns between them.
 */
export const ROUTE = [
    B3,
    reg(3224, 3746),
    reg(3227, 3742),
    reg(3225, 3740),
    reg(3220, 3738),
    B1,
    reg(3218, 3739),
    B2,
    B3,
    B4,
    reg(3247, 3743),
    reg(3249, 3744),
    reg(3252, 3738),
    B5,
    B6,
    reg(3259, 3735),
    reg(3251, 3736),
    reg(3247, 3740),
    B4,
    reg(3242, 3741),
    reg(3229, 3747),
    B3,
    reg(3224, 3746),
    B2,
    reg(3222, 3744),
    reg(3220, 3741),
    reg(3220, 3738),
    B1,
    reg(3216, 3741),
    reg(3209, 3740),
    reg(3216, 3748),
    B2,
    B3,
    B4,
    B5,
    B6,
    reg(3265, 3732),
    reg(3264, 3728),
    reg(3270, 3724),
    reg(3276, 3726),
    reg(3275, 3727),
    reg(3275, 3729),
    reg(3272, 3730),
    reg(3268, 3736),
    B6,
    B5,
    B4,
    reg(3242, 3741),
    B2,
];

/**
 * Any food, the least first: with 99 Hitpoints the skeletons took 124 in 5,733 ticks, never over 10 in 50 (c6fresh1), so a
 * bad kebab, 4 at the worst, is no danger at the 48 to 65 where one is eaten, and the fish are left for Herblore.
 */
const FOOD = leastFood();
/**
 * The fewest food a new trip starts with, and what the bank tops it up to. The leg from Prayer 90 ate 183 HP (c6fresh1):
 * 20 kebabs fall short of that one time in ten, 26 one in a thousand, and a second trip costs more than any food saves.
 */
const MIN_FOOD = 3;
const STOCK_FOOD = 26;
const EDGEVILLE = { x: 3094, z: 3492 };
/** Where a run that ends in the Wilderness walks to, north of Edgeville. */
const SOUTH = { x: 3100, z: 3515 };

const food = (v: PlanView) => v.inv(FOOD);
const wild = (v: PlanView) => isInWilderness(lvl(v), px(v), pz(v));
const stripped = (v: PlanView) => v.state.equipment.length === 0;
/** Nothing in the pack but what the trip is for: a death drops the rest. */
const packClean = (v: PlanView) => v.state.inventory.every(i => [...FOODS, 'Bones', 'Big bones'].includes(i.name));
/** The Bone Yard plan `name`, burying until `goal`. */
export const boneYard = (name: string, goal: (v: PlanView) => boolean) =>
    definePlan({
        name,
        description:
            'Prayer from the bones lying at the Wilderness Bone Yard (level 26-29), food from Edgeville; wears nothing and carries only food. ' +
            `Skeletons there attack at any combat level: needs Hitpoints ${MIN_HITPOINTS}. A death ends the plan; start it again.`,
        bankNeeds: [{ item: FOOD, count: MIN_FOOD, label: 'food for the Bone Yard' }],
        until: goal,
        requires: {
            [`Hitpoints ${MIN_HITPOINTS}+ (skeletons hunt every combat level)`]: v =>
                v.level('Hitpoints') >= MIN_HITPOINTS,
        },
        rateSkill: 'Prayer',
        phases: [
            // consumers first: a lap while stocked, or while already out there (the task leaves by itself when it must)
            phase(
                boneRoute,
                { route: ROUTE, leaveTo: SOUTH },
                {
                    name: 'bones',
                    when: v => !goal(v) && (wild(v) || (stripped(v) && packClean(v) && food(v) >= MIN_FOOD)),
                    until: goal,
                    // attacked by a player, or nothing to take: the run has walked out, so go again
                    onFail: 'continue',
                    maxFails: 3,
                },
            ),
            // the ghast leg ends with what it wears and may have a pack of Herbs: banked first, to make room for the gear
            bankAt(
                'unload',
                { ...EDGEVILLE, radius: 5 },
                { keep: [...FOODS] },
                v => !wild(v) && !stripped(v) && v.free < v.state.equipment.length,
            ),
            unequipAll('strip', v => !wild(v) && !stripped(v)),
            bankAt(
                'restock',
                { ...EDGEVILLE, radius: 5 },
                {
                    keep: [...FOODS],
                    take: [{ fill: FOOD, count: STOCK_FOOD }],
                },
                v => !wild(v) && (food(v) < MIN_FOOD || !packClean(v)),
            ),
        ],
    });

export default boneYard('bone-yard-prayer', v => v.level('Prayer') >= 99);
