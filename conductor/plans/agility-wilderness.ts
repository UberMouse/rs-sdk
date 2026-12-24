// Edgeville bank (food only) -> travel into the Wilderness to the course door -> laps until food runs short -> travel back -> bank, repeat.
import { flee, upTo } from '@conductor/plans/lib/phases';
import { WILDERNESS } from '@conductor/actions/courses';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import type { EndedRun } from '@conductor/lib/task';
import { nearSpot } from '@conductor/plans/lib/view';
import { ICE_PLATEAU_WAY } from '@conductor/lib/way';
import agility from '@conductor/tasks/agility';
import bank from '@conductor/tasks/bank';
import eat from '@conductor/tasks/eat';
import travel from '@conductor/tasks/travel';

const FOOD = /^(salmon|trout)$/i;
const DOOR = { x: 2998, z: 3915 };
const EDGEVILLE = { x: 3094, z: 3492 };
type V = PlanView;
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
/** Runs a player's attack ended, and the visits to the bank that answered them (as plans/agility-99.ts). */
const ATTACKED = 'attacked';
const RESTED = 'rested';
const noteAttack = (r: EndedRun) => (r.code === 'attacked' ? [ATTACKED] : []);
/** A player attacked since the last visit to the bank: out first, eat up and restock, then back. */
const chased = (v: V) => v.count(ATTACKED) > v.count(RESTED);
/** Started in the Wilderness, the pit cave too: what the process before met there is not known, so it leads out first. */
const strayed = (v: V) =>
    (inWild(v) || inCompound(v)) && ['agility', 'enter', 'bank'].every(name => v.runs(name) === 0);
const outFirst = (v: V) => chased(v) || strayed(v);
const REST_HP = 0.9;
const GOES_ON: ReadonlySet<string> = new Set(['losing-fight', 'low-hp', 'attacked']);

export default definePlan({
    name: 'agility-wilderness',
    method: 'agility-wilderness-course',
    description:
        'Wilderness agility course (Agility 52+): bank food at Edgeville, travel in, laps until food is short, travel out, repeat',
    ways: [ICE_PLATEAU_WAY],
    // Each player's attack is something new to the idle rail: it is the phases' `maxFails` that gives up on them.
    progress: v => v.count(ATTACKED),
    phases: [
        phase(
            agility,
            { course: 'wilderness', leave: true, minFood: 1 },
            {
                name: 'compound-out',
                when: v => inCompound(v) && outFirst(v),
                onFail: r => (GOES_ON.has(r.code ?? '') ? 'retry' : 'fail'),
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
                // A lost fight or a refused eat under attack: standing in the compound is worse than going on.
                onFail: r => (GOES_ON.has(r.code ?? '') ? 'retry' : 'fail'),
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
                onFail: r => (r.code === 'attacked' ? 'retry' : 'fail'),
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
                counts: (r, v) => (r.status === 'done' ? Array(v.count(ATTACKED) - v.count(RESTED)).fill(RESTED) : []),
            },
        ),
    ],
});
