// Edgeville bank (food only) -> travel into the Wilderness to the course door -> laps until food runs short -> travel back -> bank, repeat.
import { flee, upTo } from '@conductor/plans/lib/phases';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { nearSpot } from '@conductor/plans/lib/view';
import {
    attacks,
    chased,
    DOOR,
    EDGEVILLE,
    inCompound,
    noteAttack,
    noteRest,
    REST_HP,
    retryAttacked,
    retryInside,
    strayed,
} from '@conductor/plans/lib/wild-course';
import { ICE_PLATEAU_WAY } from '@conductor/lib/way';
import agility from '@conductor/tasks/agility';
import bank from '@conductor/tasks/bank';
import eat from '@conductor/tasks/eat';
import travel from '@conductor/tasks/travel';

const FOOD = /^(salmon|trout)$/i;
type V = PlanView;
const food = (v: V) => v.inv(FOOD);
const pos = (v: V) => v.state.player;
const atCourse = (v: V) => {
    const p = pos(v);
    return !!p && p.worldZ >= 3880 && p.worldX >= 2985 && p.worldX <= 3012;
};
const inWild = (v: V) => {
    const p = pos(v);
    return !!p && p.worldZ > 3523;
};
const outFirst = (v: V) => chased(v) || strayed(v, inWild(v), ['agility', 'enter', 'bank']);

export default definePlan({
    name: 'agility-wilderness',
    method: 'agility-wilderness-course',
    description:
        'Wilderness agility course (Agility 52+): bank food at Edgeville, travel in, laps until food is short, travel out, repeat',
    ways: [ICE_PLATEAU_WAY],
    progress: attacks,
    phases: [
        phase(
            agility,
            { course: 'wilderness', leave: true, minFood: 1 },
            {
                name: 'compound-out',
                when: v => inCompound(v) && outFirst(v),
                onFail: retryInside,
                maxFails: 10,
                counts: noteAttack,
            },
        ),
        // consumers first: laps while at the course with food for a lap
        phase(
            agility,
            { course: 'wilderness', minFood: 4 },
            {
                when: v => inCompound(v) || (atCourse(v) && food(v) >= 4 && !outFirst(v)),
                onFail: retryInside,
                maxFails: 10,
                counts: noteAttack,
            },
        ),
        // out of the Wilderness once food is short
        flee('leave', EDGEVILLE, v => inWild(v) && !inCompound(v) && (food(v) < 4 || outFirst(v)), undefined, {
            wilderness: true,
            tolerance: 6,
        }),
        phase(eat, v => ({ food: v.inv('Salmon') > 0 ? 'Salmon' : 'Trout', to: REST_HP }), {
            name: 'eat-up',
            when: v => nearSpot(v, EDGEVILLE, 15) && food(v) > 0 && v.hp.current < v.hp.max * REST_HP,
            onFail: 'continue',
            maxFails: 3,
        }),
        // in: stocked up at the bank
        phase(
            travel,
            { to: DOOR, wilderness: true, minFood: 3, tolerance: 2 },
            {
                name: 'enter',
                when: v => !atCourse(v) && !outFirst(v) && (inWild(v) ? food(v) >= 4 : food(v) >= 10),
                onFail: retryAttacked,
                maxFails: 10,
                counts: noteAttack,
            },
        ),
        phase(
            bank,
            {
                area: { x: 3094, z: 3492, radius: 5 },
                depositAllExcept: ['Salmon', 'Trout'],
                withdraw: [upTo('Salmon', 15)],
            },
            {
                when: v => !inWild(v) && (food(v) < 10 || chased(v)),
                counts: noteRest,
            },
        ),
    ],
});
