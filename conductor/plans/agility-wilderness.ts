// Edgeville bank (food only) -> travel into the Wilderness to the course door -> laps until food runs short -> travel back -> bank, repeat.
import { flee, upTo } from '@conductor/plans/lib/phases';
import { WILDERNESS } from '@conductor/actions/courses';
import { definePlan, phase } from '@conductor/lib/plan';
import { ICE_PLATEAU_WAY } from '@conductor/lib/way';
import agility from '@conductor/tasks/agility';
import bank from '@conductor/tasks/bank';
import travel from '@conductor/tasks/travel';

const FOOD = /^(salmon|trout)$/i;
const DOOR = { x: 2998, z: 3915 };
const EDGEVILLE = { x: 3094, z: 3492 };
type V = {
    inv: (i: RegExp | string) => number;
    state: { player?: { worldX: number; worldZ: number; level: number } | null };
};
const food = (v: V) => v.inv(FOOD);
const pos = (v: V) => v.state.player;
const atCourse = (v: V) => {
    const p = pos(v);
    return !!p && p.worldZ >= 3880 && p.worldX >= 2985 && p.worldX <= 3012;
};
const inCompound = (v: V) => {
    const p = pos(v);
    return !!p && !!WILDERNESS.closed?.holds({ x: p.worldX, z: p.worldZ, level: p.level });
};
const inWild = (v: V) => {
    const p = pos(v);
    return !!p && p.worldZ > 3523;
};

export default definePlan({
    name: 'agility-wilderness',
    method: 'agility-wilderness-course',
    description:
        'Wilderness agility course (Agility 52+): bank food at Edgeville, travel in, laps until food is short, travel out, repeat',
    ways: [ICE_PLATEAU_WAY],
    phases: [
        // consumers first: laps while at the course with food for a lap
        phase(
            agility,
            { course: 'wilderness', minFood: 4 },
            {
                when: v => inCompound(v) || (atCourse(v) && food(v) >= 4),
                // A lost fight or a refused eat under attack: standing in the compound is worse than going on.
                onFail: r => (r.code === 'losing-fight' || r.code === 'low-hp' ? 'retry' : 'fail'),
                maxFails: 10,
            },
        ),
        // out of the Wilderness once food is short
        flee('leave', EDGEVILLE, v => inWild(v) && !inCompound(v) && food(v) < 4, undefined, {
            wilderness: true,
            tolerance: 6,
        }),
        // in: stocked up at the bank
        phase(
            travel,
            { to: DOOR, wilderness: true, minFood: 3, tolerance: 2 },
            // Already in the Wilderness (a restart on the way), food for the laps is enough to go on.
            { name: 'enter', when: v => !atCourse(v) && (inWild(v) ? food(v) >= 4 : food(v) >= 10) },
        ),
        phase(
            bank,
            {
                area: { x: 3094, z: 3492, radius: 5 },
                depositAllExcept: ['Salmon', 'Trout'],
                withdraw: [upTo('Salmon', 15)],
            },
            { when: v => !inWild(v) && food(v) < 10 },
        ),
    ],
});
