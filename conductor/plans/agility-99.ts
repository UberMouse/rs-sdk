// Draynor bank (stash tools/logs) -> gnome course to 52 -> Edgeville, bank swordfish/tuna -> Wilderness course to 99,
// then walk back out to Edgeville. A bot already at 52 or more (a quest XP pick) goes straight to the Wilderness.
import { isInWilderness } from '@conductor/lib/wilderness';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt, upTo, walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import agility from '@conductor/tasks/agility';

const FOOD = /^(swordfish|tuna)$/i;
const DOOR = { x: 2998, z: 3915 };
const GNOME = { x: 2474, z: 3436 };
const EDGEVILLE = { x: 3094, z: 3492 };
/** The Wilderness course's level. */
const WILD_LEVEL = 52;
const food = (v: PlanView) => v.inv(FOOD);
const agl = (v: PlanView) => v.level('Agility');
const low = (v: PlanView) => agl(v) < WILD_LEVEL;
const inWild = (v: PlanView) => {
    const p = v.state.player;
    return !!p && isInWilderness(p.level, p.worldX, p.worldZ);
};
/** Inside the course's compound, or in its pit cave (whose ladder leads back into it). */
const inCompound = (v: PlanView) => {
    const p = v.state.player;
    if (!p || p.worldX < 2985 || p.worldX > 3012) return false;
    return (p.worldZ >= 3931 && p.worldZ <= 3970) || (p.worldZ >= 10330 && p.worldZ <= 10370);
};
/** At the course: the compound, or the door, ridge and wolf field south of it. */
const atWild = (v: PlanView) => inCompound(v) || nearSpot(v, DOOR, 14);
const atGnome = (v: PlanView) => nearSpot(v, GNOME, 40);
const atEdge = (v: PlanView) => nearSpot(v, EDGEVILLE, 15);
/** Ready for the course, short of food and outside the Wilderness: fetch some first. */
const restock = (v: PlanView) => !low(v) && agl(v) < 99 && !inWild(v) && food(v) < 10;

export default definePlan({
    name: 'agility-99',
    bankNeeds: [{ item: FOOD, count: 20, label: 'Swordfish or Tuna (for the Wilderness laps 52-99)' }],
    description:
        'Agility 1 -> 99: gnome course to 52, then the Wilderness course to 99, ending in Edgeville. ' +
        'The bot carries only swordfish or tuna, nothing of value: a player who attacks in the Wilderness is ridden out ' +
        '(eat and carry on lapping, never fight back); a death loses only that food and ends the run, and running the ' +
        'plan again restocks and carries on.',
    until: v => agl(v) >= 99 && !inWild(v),
    phases: [
        phase(
            agility,
            { course: 'wilderness', minFood: 4, toLevel: 99 },
            {
                name: 'wild-laps',
                // Inside the compound it runs whatever the food or level: the task's own stop leaves by the gate.
                when: v => !low(v) && (inCompound(v) || (agl(v) < 99 && atWild(v) && food(v) >= 4)),
            },
        ),
        walk(
            'leave',
            EDGEVILLE,
            v => !low(v) && inWild(v) && !inCompound(v) && (agl(v) >= 99 || food(v) < 4),
            undefined,
            { wilderness: true, minFood: 1, tolerance: 6 },
        ),
        walk('enter', DOOR, v => !low(v) && agl(v) < 99 && !atWild(v) && food(v) >= 10, undefined, {
            wilderness: true,
            minFood: 3,
            tolerance: 2,
        }),
        bankAt(
            'bank-edge',
            { ...EDGEVILLE, radius: 5 },
            { keep: ['Swordfish', 'Tuna'], take: [upTo('Swordfish', 24)] },
            v => restock(v) && atEdge(v),
        ),
        walk('to-edge', EDGEVILLE, v => restock(v) && !atEdge(v), undefined, { tolerance: 4 }),
        phase(
            agility,
            { course: 'gnome' },
            { name: 'gnome-laps', when: v => low(v) && atGnome(v), until: v => !low(v) },
        ),
        walk('to-gnome', GNOME, v => low(v) && !atGnome(v) && v.runs('bank-draynor') > 0),
        bankAt(
            'bank-draynor',
            { x: 3092, z: 3243, radius: 5 },
            { keep: [] },
            v => low(v) && v.runs('bank-draynor') === 0,
        ),
    ],
});
