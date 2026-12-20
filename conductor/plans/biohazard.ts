// Biohazard (server/content/scripts/quests/quest_biohazard, id biohazard, varp 0-16, 16 = done), start to done.
// Needs Plague City done (Elena's house door). The quest tab shows only none/started/done, so the stages ride on held
// items, position and the dialog and message history:
//   0 -> 1 Elena (house 2592,3336); 1 -> 2 Jerico (2612,3324); his cupboard (2611,3326) gives Bird feed; a Pigeon cage
//   lies behind his house (2618,3324); Bird feed used on the Watchtower (2559-2563,3301-3306) -> 3; the cage opened
//   inside that zone -> 4; Omart (2559,3266) puts you over the wall on a rope ladder -> 5 (West Ardougne, 2556,3267).
//   Rotten apples on the ground (2535,3333) used on the HQ cauldron -> 6; Nurse Sarah's cupboard (2517,3276) gives a
//   Doctors' gown; worn, the HQ door lets you in; the sick Mourner upstairs is made to attack and drops a Key; the Key
//   opens the gate, the crate has the Distillator -> 7; Kilron (2556,3266) takes you back; Elena -> 10 (three vials,
//   a plague sample); the Chemist (Rimmington, 2934,3210) -> 12 and Touch paper; Chancy gets the honey, Hops the
//   broline, DeVinci the ethenea; they wait in Varrock (Dancing Donkey, ~3270,3390) and hand them back; priest gown and
//   robe worn, Guidor (3285,3381) -> 14; Elena -> 15; King Lathas (castle, 2578,3293 level 1) -> 16.
// Start save: lib:biohazard-start (Plague City done, East Ardougne market, a Priest gown and a Priest robe in the pack:
// the Fancy clothes store sells both under one name, which the shop task cannot tell apart).
// Restart-safe: gates read held items, the position and the dialog and message history, never run counts.
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    at,
    dialog,
    F,
    interactUse,
    itemOp,
    locOp,
    openLoc,
    search,
    stairs,
    talkTo,
    tile,
    walk,
    wear,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import {
    box,
    has,
    heardPage as heard,
    lastIs,
    lvl as level,
    px,
    pz,
    started as questStarted,
    wears,
} from '@conductor/plans/lib/view';
import pickup from '@conductor/tasks/pickup';

const ID = 'biohazard';
const n = (v: PlanView, name: string) => v.inv(name);
const started = (v: PlanView) => questStarted(v, ID);
const none = (v: PlanView) => v.quest(ID) === 'none';
const surface = (v: PlanView) => pz(v) < 6000;
const east = (v: PlanView) => surface(v) && px(v) >= 2557;
const west = (v: PlanView) => surface(v) && px(v) < 2557;

const spokeJerico = (v: PlanView) => heard(v, /Omart is waiting for you/i);
const hasFeed = (v: PlanView) => has(v, 'Bird feed');
const fed = (v: PlanView) => heard(v, /do not seem to notice|hand full of seeds/i);
const poisoned = (v: PlanView) => heard(v, /dissolves into the stew/i);
// The HQ dining room with the cauldron: its door is locked until the stew is poisoned; the fence (2541,3331) is climbed.
const inDining = (v: PlanView) => west(v) && box(v, 2542, 2550, 3329, 3333);
const gownWorn = (v: PlanView) => wears(v, /^Doctors' gown$/i);
const hasGown = (v: PlanView) => gownWorn(v) || has(v, "Doctors' gown");
const inHut = (v: PlanView) => west(v) && box(v, 2515, 2519, 3272, 3276);
const hasKey = (v: PlanView) => has(v, 'Key');
// The inventory view lags the crate search, so the finds message counts too until Elena has been handed it.
const hasDistillator = (v: PlanView) =>
    has(v, 'Distillator') || (heard(v, /find Elena.s distillator/i) && !heard(v, /hand Elena the distillator/i));
const inHQ = (v: PlanView) => west(v) && box(v, 2543, 2556, 3321, 3334);
const honey = (v: PlanView) => n(v, 'Liquid honey');
const broline = (v: PlanView) => n(v, 'Sulphuric broline');
const ethanea = (v: PlanView) => n(v, 'Ethanea');
const sample = (v: PlanView) => n(v, 'Plague sample');
const paper = (v: PlanView) => n(v, 'Touch paper');
const anyVial = (v: PlanView) => honey(v) + broline(v) + ethanea(v) > 0;
const allVials = (v: PlanView) => honey(v) > 0 && broline(v) > 0 && ethanea(v) > 0;
const nearChem = (v: PlanView) => surface(v) && box(v, 2915, 2950, 3200, 3230);
const nearDonkey = (v: PlanView) => surface(v) && box(v, 3255, 3295, 3375, 3400);
const priestWorn = (v: PlanView) => v.state.equipment.filter(i => /^Priest gown$/i.test(i.name)).length >= 2;
// Guidor takes the sample, the touch paper and the three vials: with the Key still held, none of them left is "after Guidor".
const guidorDone = (v: PlanView) =>
    heard(v, /there is no plague/i) ||
    (hasKey(v) &&
        heard(v, /three vials and a sample/i) &&
        sample(v) === 0 &&
        paper(v) === 0 &&
        !anyVial(v) &&
        !hasDistillator(v));
const reported = (v: PlanView) => heard(v, /King of East Ardougne/i);
// A step of the way out of the HQ has just ended: the position view lags, so a no-op walk settles it before the next pick.
const exitStep = (v: PlanView) => lastIs(v, 'gate-out', 'hq-door-up', 'hq-stairs-down');
const released = (v: PlanView) => heard(v, /pigeons fly towards|mourners frantically/i);
// Leaving with the distillator: the West, the distillator held, on that floor.
const leaving = (v: PlanView, floor: number) => started(v) && west(v) && hasDistillator(v) && level(v) === floor;
// The gown errand in the West: the stew poisoned and no gown yet.
const nurse = (v: PlanView) => started(v) && west(v) && poisoned(v) && !hasGown(v);
// The East before the bird feed: no feed, not fed, the pigeons not released and no Key yet.
const jericoStage = (v: PlanView) => started(v) && east(v) && !hasFeed(v) && !fed(v) && !released(v) && !hasKey(v);
// The HQ front door (in and out) and Jerico's cupboard (search and open), each the target of several phases.
const HQ_DOOR = tile(2551, 3320);
const JERICO_CUPBOARD = tile(2611, 3326);

export default questPlan(ID, {
    name: 'biohazard',
    description:
        'Biohazard: Elena, Jerico (bird feed, pigeons), the wall, the HQ stew and gown, the distillator, the vials via Rimmington to Varrock and Guidor, Elena, King Lathas.',
    // The quest tab and the story's key items and events; the vial errands and walking cycles do not count.
    progress: v =>
        progressFlags(v, ID, [
            ['feed', hasFeed],
            ['fed', fed],
            ['poisoned', poisoned],
            ['gown', hasGown],
            ['distillator', hasDistillator],
            ['vials', allVials],
            ['guidor', guidorDone],
            ['reported', reported],
        ]),
    phases: [
        // --- the finish: Elena, then King Lathas ---
        talkTo(
            'lathas',
            { npc: '^King Lathas$', at: at(2578, 3293, 2, 1) },
            v => started(v) && guidorDone(v) && reported(v),
            { maxFails: 3 },
            { choices: ['understand'] },
        ),
        talkTo(
            'elena-report',
            { npc: '^Elena$', at: at(2592, 3337, 2) },
            v => started(v) && guidorDone(v) && !reported(v),
            {
                maxFails: 3,
            },
        ),
        // --- Guidor in Varrock: priest gown and robe worn, the vials back from the errand boys ---
        talkTo(
            'guidor',
            { npc: '^Guidor$', at: at(3285, 3381, 2) },
            v => started(v) && !guidorDone(v) && allVials(v) && paper(v) > 0 && priestWorn(v) && !nearChem(v),
            { maxFails: 3 },
            { choices: ['assistance', 'pupil Elena', 'Elena wanted'] },
        ),
        openLoc(
            'guidor-door',
            '^Door$',
            at(3284, 3382),
            v =>
                started(v) &&
                !guidorDone(v) &&
                allVials(v) &&
                priestWorn(v) &&
                px(v) >= 3283 &&
                px(v) <= 3300 &&
                !lastIs(v, 'guidor-door', 'guidor'),
            F(3),
            tile(3282, 3382),
        ),
        wear(
            'wear-priest',
            [
                { name: 'Priest gown', id: 426 },
                { name: 'Priest gown', id: 428 },
            ],
            v => started(v) && allVials(v) && !priestWorn(v) && paper(v) > 0,
        ),
        talkTo(
            'get-devinci',
            { npc: '^DeVinci$', at: at(3274, 3390, 2) },
            v => started(v) && nearDonkey(v) && ethanea(v) === 0 && paper(v) > 0,
            { maxFails: 3 },
        ),
        talkTo(
            'get-hops',
            { npc: '^Hops$', at: at(3268, 3389, 2) },
            v => started(v) && nearDonkey(v) && broline(v) === 0 && paper(v) > 0,
            { maxFails: 3 },
        ),
        talkTo(
            'get-chancy',
            { npc: '^Chancy$', at: at(3270, 3391, 2) },
            v => started(v) && nearDonkey(v) && honey(v) === 0 && paper(v) > 0,
            { maxFails: 3 },
        ),
        walk(
            'to-varrock',
            { x: 3271, z: 3390 },
            v => started(v) && paper(v) > 0 && sample(v) > 0 && !anyVial(v) && !nearDonkey(v),
            { maxFails: 3 },
            { tolerance: 4 },
        ),
        // --- the errand boys outside the Chemist's house (Rimmington) ---
        talkTo(
            'give-devinci',
            { npc: '^DeVinci$', at: at(2933, 3219, 2) },
            v => started(v) && paper(v) > 0 && ethanea(v) > 0 && !nearDonkey(v),
            { maxFails: 3 },
            { choices: ['ethanea|ethenea'] },
        ),
        talkTo(
            'give-hops',
            { npc: '^Hops$', at: at(2931, 3219, 2) },
            v => started(v) && paper(v) > 0 && broline(v) > 0 && !nearDonkey(v),
            { maxFails: 3 },
            { choices: ['sulphuric'] },
        ),
        talkTo(
            'give-chancy',
            { npc: '^Chancy$', at: at(2935, 3219, 2) },
            v => started(v) && paper(v) > 0 && honey(v) > 0 && !nearDonkey(v),
            { maxFails: 3 },
            { choices: ['liquid honey'] },
        ),
        talkTo(
            'chemist',
            { npc: '^Chemist$', at: at(2934, 3211, 2) },
            v => started(v) && sample(v) > 0 && paper(v) === 0 && anyVial(v),
            { maxFails: 3 },
            { choices: ['Elena.s friend', 'Guidor'] },
        ),
        // The inventory view lags the crate search by a tick: a no-op walk lets it catch up before the next pick.
        walk(
            'settle-crate',
            { x: 2554, z: 3326, level: 1 },
            v => started(v) && west(v) && hasKey(v) && lastIs(v, 'crate'),
            { maxFails: 3 },
            { tolerance: 3 },
        ),
        // --- the finish of the West trip: the distillator back to Elena (Kilron takes you over the wall) ---
        talkTo(
            'elena-distillator',
            { npc: '^Elena$', at: at(2592, 3337, 2) },
            v => started(v) && east(v) && hasDistillator(v),
            { maxFails: 3 },
        ),
        walk(
            'settle-exit-up',
            { x: 2549, z: 3326, level: 1 },
            v => leaving(v, 1) && exitStep(v),
            { maxFails: 3 },
            {
                tolerance: 8,
            },
        ),
        walk(
            'settle-exit-stairs',
            { x: 2545, z: 3325 },
            v => leaving(v, 0) && lastIs(v, 'hq-stairs-down'),
            { maxFails: 3 },
            { tolerance: 6 },
        ),
        walk(
            'settle-exit-door',
            { x: 2551, z: 3316 },
            v => leaving(v, 0) && v.last?.phase?.startsWith('hq-door-out') === true && v.last?.status === 'done',
            { maxFails: 3 },
            { tolerance: 8 },
        ),
        // The stairs room (2542-2546) is walled off from the kitchen by a door the long walk to the front door gets stuck in.
        walk(
            'hq-kitchen',
            { x: 2547, z: 3325 },
            v => leaving(v, 0) && box(v, 2541, 2546, 3320, 3334) && !lastIs(v, 'hq-stairs-down', 'hq-kitchen'),
            { maxFails: 3 },
            { tolerance: 1 },
        ),
        openLoc(
            'hq-door-out-a',
            '^Door$',
            at(2551, 3322),
            v =>
                started(v) &&
                west(v) &&
                hasDistillator(v) &&
                !lastIs(v, 'hq-door-out-a') &&
                level(v) === 0 &&
                inHQ(v) &&
                (px(v) >= 2547 || lastIs(v, 'hq-kitchen')),
            F(3),
            HQ_DOOR,
        ),
        openLoc(
            'hq-door-out-b',
            '^Door$',
            at(2551, 3322),
            v =>
                started(v) &&
                west(v) &&
                hasDistillator(v) &&
                lastIs(v, 'hq-door-out-a') &&
                v.last?.status === 'failed' &&
                level(v) === 0 &&
                inHQ(v) &&
                px(v) >= 2547,
            F(3),
            HQ_DOOR,
        ),
        stairs(
            'hq-stairs-down',
            '^Staircase$',
            '^Climb-down$',
            at(2544, 3325, 1, 1),
            v => leaving(v, 1) && px(v) <= 2546,
            {
                maxFails: 3,
            },
        ),
        openLoc(
            'hq-door-up',
            '^Door$',
            at(2548, 3325, 1, 1),
            v => leaving(v, 1) && px(v) >= 2547 && px(v) <= 2551,
            { maxFails: 3 },
            tile(2547, 3325, 1),
        ),
        openLoc(
            'gate-out',
            '^Gate$',
            at(2552, 3326, 1, 1),
            v => leaving(v, 1) && px(v) >= 2552 && !lastIs(v, 'gate-out'),
            F(3),
            tile(2551, 3326, 1),
        ),
        talkTo(
            'kilron',
            { npc: '^Kilron$', at: at(2556, 3266, 2) },
            v => started(v) && west(v) && hasDistillator(v) && !exitStep(v),
            { maxFails: 3 },
            { choices: ['Yes I do'] },
        ),
        search(
            'crate',
            '^Crate$',
            tile(2554, 3327, 1),
            at(2554, 3326, 1, 1),
            'distillator',
            v =>
                started(v) &&
                west(v) &&
                hasKey(v) &&
                !hasDistillator(v) &&
                level(v) === 1 &&
                (px(v) >= 2551 || lastIs(v, 'gate')) &&
                !lastIs(v, 'crate', 'settle-crate'),
            { maxFails: 3 },
        ),
        openLoc(
            'gate',
            '^Gate$',
            at(2550, 3326, 1, 1),
            v =>
                started(v) &&
                west(v) &&
                hasKey(v) &&
                !hasDistillator(v) &&
                level(v) === 1 &&
                px(v) <= 2550 &&
                !lastIs(v, 'gate'),
            { maxFails: 3 },
        ),
        talkTo(
            'sick-mourner',
            { npc: '^Mourner$', at: at(2549, 3326, 2, 1) },
            v =>
                started(v) && gownWorn(v) && west(v) && !hasKey(v) && !hasDistillator(v) && (inHQ(v) || level(v) === 1),
            { maxFails: 3 },
            { choices: ['hold your breath'] },
        ),
        openLoc(
            'hq-door',
            '^Door$',
            at(2551, 3318),
            v =>
                started(v) &&
                gownWorn(v) &&
                west(v) &&
                !hasKey(v) &&
                !hasDistillator(v) &&
                !inHQ(v) &&
                level(v) === 0 &&
                !lastIs(v, 'hq-door'),
            { maxFails: 3 },
            HQ_DOOR,
        ),
        wear('wear-gown', ["Doctors' gown"], v => started(v) && west(v) && has(v, "Doctors' gown")),
        openLoc(
            'nurse-door',
            '^Door$',
            at(2520, 3275),
            v => nurse(v) && !inHut(v) && !lastIs(v, 'nurse-door'),
            F(4),
            tile(2519, 3275),
        ),
        search(
            'nurse-search',
            '^Cupboard$',
            tile(2517, 3276),
            at(2518, 3276),
            'find a',
            v => nurse(v) && !lastIs(v, 'nurse-open'),
            F(6),
        ),
        // The opened cupboard shows its Search option some 15 s late: Nurse Sarah's chat fills the time.
        talkTo(
            'nurse-talk',
            { npc: '^Nurse Sarah$', at: at(2517, 3274) },
            v => nurse(v) && lastIs(v, 'nurse-open'),
            F(3),
        ),
        openLoc(
            'nurse-open',
            '^Cupboard$',
            at(2518, 3276),
            v => nurse(v) && !lastIs(v, 'nurse-open'),
            F(6),
            tile(2517, 3276),
        ),
        locOp(
            'fence',
            '^Fence$',
            '^Climb-over$',
            at(2541, 3333),
            v => started(v) && west(v) && has(v, 'Rotten apples') && !inDining(v) && !lastIs(v, 'fence'),
            { maxFails: 3 },
            { tile: tile(2541, 3331) },
        ),
        interactUse(
            'poison',
            '^Rotten apples$',
            '^Cauldron$',
            at(2543, 3331),
            v => started(v) && west(v) && has(v, 'Rotten apples') && (inDining(v) || lastIs(v, 'fence')),
            { maxFails: 3 },
            { expect: 'dissolves into the stew' },
        ),
        phase(
            pickup,
            { area: { x: 2535, z: 3333, radius: 4 }, items: [{ item: 'Rotten apples', count: 1 }] },
            {
                name: 'apple',
                when: v => started(v) && west(v) && n(v, 'Rotten apples') === 0 && !poisoned(v),
                maxFails: 3,
            },
        ),
        // Omart's chat closes (if_close, a rope throw) before the crossing question, which opens as a new dialog.
        dialog(
            'omart-cross',
            v => started(v) && east(v) && released(v) && (lastIs(v, 'omart') || v.state.dialog.isOpen),
            F(3),
            { choices: ['lets do it|let.s do it'] },
        ),
        talkTo('omart', { npc: '^Omart$', at: at(2559, 3267, 2) }, v => started(v) && east(v) && released(v), F(4)),
        itemOp(
            'release',
            '^Pigeon cage$',
            '^Open$',
            v => started(v) && east(v) && fed(v) && !released(v) && has(v, 'Pigeon cage'),
            { maxFails: 3 },
            { at: at(2565, 3304), expect: 'fly towards' },
        ),
        interactUse(
            'feed',
            '^Bird feed$',
            '^Watchtower$',
            at(2565, 3304),
            v => started(v) && east(v) && hasFeed(v) && has(v, 'Pigeon cage'),
            { maxFails: 3 },
            { expect: 'do not seem to notice' },
        ),
        phase(
            pickup,
            { area: { x: 2618, z: 3324, radius: 4 }, items: [{ item: 'Pigeon cage', count: 1 }] },
            {
                name: 'cage',
                when: v => started(v) && east(v) && hasFeed(v) && n(v, 'Pigeon cage') === 0 && !released(v),
                maxFails: 3,
            },
        ),
        search(
            'cupboard-search',
            '^Cupboard$',
            JERICO_CUPBOARD,
            at(2612, 3326),
            undefined,
            v => jericoStage(v) && spokeJerico(v),
            F(6),
        ),
        openLoc(
            'cupboard-open',
            '^Cupboard$',
            at(2612, 3326),
            v => jericoStage(v) && spokeJerico(v),
            F(6),
            JERICO_CUPBOARD,
        ),
        talkTo('jerico', { npc: '^Jerico$', at: at(2612, 3324, 2) }, v => jericoStage(v) && !spokeJerico(v), {
            maxFails: 3,
        }),
        talkTo(
            'elena-start',
            { npc: '^Elena$', at: at(2592, 3337, 2) },
            v => none(v) && east(v),
            { maxFails: 3 },
            { choices: ['retrieve it'] },
        ),
    ],
});
