// The Restless Ghost (server/content/scripts/quests/quest_priest, areas/area_lumbridge/scripts/father_{aereck,urhney}.rs2)
// as phases chosen from the inventory, the worn items and the previous phase, so it resumes after any phase:
//   Father Aereck (Lumbridge chapel) -> Father Urhney (swamp house; Ghostspeak amulet) -> wear the amulet ->
//   open the coffin in the graveyard behind the chapel, talk to the Restless ghost (it stays 100 ticks after
//   the coffin is opened) -> Wizards' Tower basement: take the Skull from the ground (a level-13 skeleton
//   appears and attacks; flee it to the coffin) -> open the coffin again, use the Skull on it.
// The quest tab (green = done) ends the plan, but it shows no stage, so a phase whose conversation depends on the
// stage (Aereck, the ghost) runs with onFail 'continue' and the next phase is chosen from `last`: a conversation
// from a later quest state offers other choices, fails, and the plan moves on.
import { phase, type PlanView } from '@conductor/lib/plan';
import { flee, itemOp, openLoc, talkTo, talkUse, walk } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { inCombat, wears } from '@conductor/plans/lib/view';
import pickup from '@conductor/tasks/pickup';

const AMULET = /^Ghostspeak amulet$/i;
const COFFIN_SPOT = { x: 3248, z: 3195, tolerance: 2 };
// West of the Lumbridge road (Draynor, the Wizards' Tower): the walker's route from there to Lumbridge dies at the river
// bank ((3104,3163) inside the tower: "path ends 129 tiles away at (3113,3160)"), so the first leg goes out of the
// tower door at (3109,3168) and along the road. Any other start walks on its own.
const WEST_OF_LUMBRIDGE = 3170;
/** Underground areas (the tower basement) sit at z >= 6400 on floor 0 of the same map. */
const UNDERGROUND_Z = 6400;
const TOWER_DOOR = { x: 3109, z: 3168 };
const SKULL_SPOT = { x: 3120, z: 9567 };

const worn = (v: PlanView) => wears(v, AMULET);
/** On the surface west of Lumbridge, before the amulet: the quest's first half starts from the chapel and the swamp house. */
const westStart = (v: PlanView) =>
    v.floor === 0 &&
    v.z < UNDERGROUND_Z &&
    v.x < WEST_OF_LUMBRIDGE &&
    v.inv('Skull') === 0 &&
    v.inv(AMULET) === 0 &&
    !worn(v);
const lastWas = (v: PlanView, name: string) => v.last?.phase === name;

export default questPlan('priest', {
    name: 'restless-ghost',
    description:
        'The Restless Ghost: Father Aereck -> Father Urhney (amulet) -> wear it -> ghost at the coffin -> Wizards Tower basement skull -> skull on the coffin; resumes from the inventory.',
    phases: [
        walk('to-lumbridge', { x: 3244, z: 3200, level: 0 }, westStart, undefined, {
            tolerance: 6,
            waypoints: [TOWER_DOOR],
        }),
        // The finish: the coffin was just opened (or already was): use the skull on it.
        talkUse(
            'use-skull',
            ['^Skull$'],
            '^Coffin$',
            undefined,
            COFFIN_SPOT,
            v => v.inv('Skull') > 0 && lastWas(v, 'open-coffin-final'),
        ),
        itemOp('wear-amulet', AMULET.source, '^wear', v => v.inv(AMULET) > 0),
        // The skeleton the skull summons is chasing: run to the coffin (travel may start in combat).
        flee(
            'flee-skeleton',
            { x: COFFIN_SPOT.x, z: COFFIN_SPOT.z, level: 0 },
            v => v.inv('Skull') > 0 && inCombat(v),
            undefined,
            { tolerance: 3 },
        ),
        openLoc('open-coffin-final', '^Coffin$', COFFIN_SPOT, v => v.inv('Skull') > 0, { onFail: 'continue' }),
        phase(
            pickup,
            { area: { ...SKULL_SPOT, radius: 3 }, items: [{ item: 'Skull' }] },
            {
                name: 'fetch-skull',
                when: v => worn(v) && (v.runs('ghost-talk') > 0 || lastWas(v, 'ghost-talk')),
            },
        ),
        talkTo(
            'ghost-talk',
            { npc: 'Restless ghost', at: COFFIN_SPOT },
            v => lastWas(v, 'open-coffin'),
            { onFail: 'continue' },
            { choices: ['now tell me what the problem is'] },
        ),
        openLoc('open-coffin', '^Coffin$', COFFIN_SPOT, v => worn(v) && !lastWas(v, 'ghost-talk'), {
            onFail: 'continue',
        }),
        talkTo(
            'urhney',
            { npc: 'Father Urhney', at: { x: 3235, z: 3153, tolerance: 2 } },
            v => v.runs('aerick') > 0 || lastWas(v, 'aerick'),
            undefined,
            { choices: ['Father Aereck sent me', 'ghost haunting his graveyard'] },
        ),
        talkTo(
            'aerick',
            { npc: 'Father Aereck', at: { x: 3244, z: 3206, tolerance: 3 } },
            undefined,
            { onFail: 'continue' },
            { choices: ["I'm looking for a quest"] },
        ),
    ],
    // The quest tab and the steps in order: the amulet, the ghost spoken to, the skull.
    progress: v =>
        [
            v.quest('priest'),
            v.runs('aerick') > 0 ? 'aereck' : '',
            v.runs('urhney') > 0 ? 'urhney' : '',
            v.inv(AMULET) > 0 || worn(v) ? 'amulet' : '',
            v.runs('ghost-talk') > 0 ? 'ghost' : '',
            v.inv('Skull') > 0 ? 'skull' : '',
        ].join('|'),
});
