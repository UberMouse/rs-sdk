// The Restless Ghost (server/content/scripts/quests/quest_priest, areas/area_lumbridge/scripts/father_{aereck,urhney}.rs2)
// as phases chosen from the inventory, the worn items and the previous phase, so it resumes after any phase:
//   Father Aereck (Lumbridge chapel) -> Father Urhney (swamp house; Ghostspeak amulet) -> wear the amulet ->
//   open the coffin in the graveyard behind the chapel, talk to the Restless ghost (it stays 100 ticks after
//   the coffin is opened) -> Wizards' Tower basement: take the Skull from the ground (a level-13 skeleton
//   appears and attacks; flee it to the coffin) -> open the coffin again, use the Skull on it.
// The quest tab (green = done) ends the plan, but it shows no stage, so a phase whose conversation depends on the
// stage (Aereck, the ghost) runs with onFail 'continue' and the next phase is chosen from `last`: a conversation
// from a later quest state offers other choices, fails, and the plan moves on.
import { exact } from '@conductor/lib/intents';
import {
    all,
    any,
    flee,
    get,
    go,
    held,
    inCombat,
    item,
    just,
    lacks,
    not,
    open,
    questSteps,
    readJournal,
    did,
    op,
    talk,
    useEach,
    who,
    worn,
    written,
} from '@conductor/plans/lib/quest-steps';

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

const wearing = worn(AMULET);
/** On the surface west of Lumbridge, before the amulet: the quest's first half starts from the chapel and the swamp house. */
const westStart = all(
    v => v.floor === 0 && v.z < UNDERGROUND_Z && v.x < WEST_OF_LUMBRIDGE,
    '!Skull',
    lacks(AMULET),
    not(wearing),
);
// The NPC names are unanchored patterns, as the plan always matched them.
/**
 * Behind it, in this run or, after a restart, by the quest journal. A talk that failed may have been held at an earlier
 * run, so what comes after it is tried once; failing too, it leads back to the talk.
 */
const sent = any(did('aerick').some, just('aerick'), written('priest', /should find Father Urhney/));
const told = any(did('ghost-talk').some, just('ghost-talk'), written('priest', /stolen his skull/));
const ghost = who(/Restless ghost/, COFFIN_SPOT);
const urhney = who(/Father Urhney/, { x: 3235, z: 3153, tolerance: 2 });
const aereck = who(/Father Aereck/, { x: 3244, z: 3206, tolerance: 3 });

export default questSteps('priest', {
    name: 'restless-ghost',
    description:
        'The Restless Ghost: Father Aereck -> Father Urhney (amulet) -> wear it -> ghost at the coffin -> Wizards Tower basement skull -> skull on the coffin; resumes from the inventory.',
    fails: { retryUnhurt: 3 },
    // The quest tab and the steps in order: the amulet, the ghost spoken to, the skull.
    flags: {
        aereck: did('aerick').some,
        urhney: did('urhney').some,
        amulet: any(held(AMULET), wearing),
        ghost: did('ghost-talk').some,
        skull: 'Skull',
    },
    steps: [
        go('to-lumbridge', { x: 3244, z: 3200, level: 0 }, westStart, { tol: 6, p: { waypoints: [TOWER_DOOR] } }),
        // The finish: the coffin was just opened (or already was): use the skull on it.
        useEach('use-skull', ['Skull'], 'Coffin', COFFIN_SPOT, ['Skull', just('open-coffin-final')], {
            // another player may close it in between: opened again
            skip: 4,
        }),
        item('wear-amulet', AMULET.source, '^wear', held(AMULET)),
        // The skeleton the skull summons is chasing: run to the coffin (travel may start in combat).
        flee('flee-skeleton', { x: COFFIN_SPOT.x, z: COFFIN_SPOT.z, level: 0 }, ['Skull', inCombat], {
            tol: 3,
            // hurt it runs on: standing still is worse
            retry: 3,
        }),
        readJournal('priest', 'aerick'),
        open('open-coffin-final', 'Coffin', COFFIN_SPOT, 'Skull', { skip: true }),
        get('fetch-skull', [SKULL_SPOT.x, SKULL_SPOT.z, 3], ['Skull'], [wearing, told]),
        talk('ghost-talk', ghost, just('open-coffin'), { skip: true, ch: ['now tell me what the problem is'] }),
        // An open one (another player's, for 300 ticks) calls the ghost by its Search.
        op('open-coffin', 'Coffin', /^(Open|Search)$/, COFFIN_SPOT, [wearing, not(just('ghost-talk'))], { skip: true }),
        // A death takes the amulet; he gives a spare for as long as the account has none.
        talk('urhney-again', urhney, [written('priest', /I found Father Urhney/), lacks(AMULET), not(wearing)], {
            ch: ["I've lost the amulet"],
            obtains: [exact('Ghostspeak amulet', "the quest's own amulet, the one Father Urhney hands out")],
        }),
        talk('urhney', urhney, sent, {
            ch: ['Father Aereck sent me', 'ghost haunting his graveyard'],
            // with a full pack he drops it: a slot is freed first
            obtains: [exact('Ghostspeak amulet', "the quest's own amulet, the one Father Urhney hands out")],
        }),
        talk('aerick', aereck, { skip: true, ch: ["I'm looking for a quest"] }),
    ],
});
