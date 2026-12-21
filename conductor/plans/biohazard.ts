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
import { wear as wearPhase } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    begun,
    type Cond,
    cont,
    dialogOpen,
    floor,
    get,
    go,
    held,
    inBox,
    inv,
    item,
    just,
    not,
    op,
    open,
    questSteps,
    raw,
    said,
    search,
    stage,
    stairs,
    staged,
    started,
    talk,
    unsaid,
    use,
    who,
    worn,
} from '@conductor/plans/lib/quest-steps';
import { px, pz } from '@conductor/plans/lib/view';

const ID = 'biohazard';
const questOn = started(ID);
const surface: Cond = v => pz(v) < 6000;
const xIn =
    (lo: number, hi = Infinity): Cond =>
    v =>
        px(v) >= lo && px(v) <= hi;
const east = all(surface, xIn(2557));
const west = all(surface, v => px(v) < 2557);

const spokeJerico = said(/Omart is waiting for you/i);
const fed = said(/do not seem to notice|hand full of seeds/i);
const poisoned = said(/dissolves into the stew/i);
// The HQ dining room with the cauldron: its door is locked until the stew is poisoned; the fence (2541,3331) is climbed.
const inDining = all(west, inBox(2542, 2550, 3329, 3333));
const gownWorn = worn(/^Doctors' gown$/i);
const hasGown = any(gownWorn, "Doctors' gown");
const inHut = all(west, inBox(2515, 2519, 3272, 3276));
// The inventory view lags the crate search, so the finds message counts too until Elena has been handed it.
const hasDistillator = any(
    'Distillator',
    all(said(/find Elena.s distillator/i), unsaid(/hand Elena the distillator/i)),
);
const inHQ = all(west, inBox(2543, 2556, 3321, 3334));
const honey = inv('Liquid honey');
const broline = inv('Sulphuric broline');
const ethanea = inv('Ethanea');
const sample = inv('Plague sample');
const paper = inv('Touch paper');
const anyVial = any(honey.some, broline.some, ethanea.some);
const allVials = all('Liquid honey', 'Sulphuric broline', 'Ethanea');
const nearChem = all(surface, inBox(2915, 2950, 3200, 3230));
const nearDonkey = all(surface, inBox(3255, 3295, 3375, 3400));
const priestWorn: Cond = v => v.state.equipment.filter(i => /^Priest gown$/i.test(i.name)).length >= 2;
// Guidor takes the sample, the touch paper and the three vials: with the Key still held, none of them left is "after Guidor".
const guidorDone = any(
    said(/there is no plague/i),
    all('Key', said(/three vials and a sample/i), sample.none, paper.none, not(anyVial), not(hasDistillator)),
);
const reported = said(/King of East Ardougne/i);
// A step of the way out of the HQ has just ended: the position view lags, so a no-op walk settles it before the next pick.
const exitStep = just('gate-out', 'hq-door-up', 'hq-stairs-down');
const released = said(/pigeons fly towards|mourners frantically/i);
// Leaving with the distillator: the West, the distillator held, on that floor.
const leaving = (n: number) => all(west, hasDistillator, floor(n));
// The gown errand in the West: the stew poisoned and no gown yet.
const nurse = all(west, poisoned, not(hasGown));
// The East before the bird feed: no feed, not fed, the pigeons not released and no Key yet.
const jericoStage = all(east, '!Bird feed', not(fed), not(released), '!Key');
const lastFailed: Cond = v => v.last?.status === 'failed';
const doorOutDone: Cond = v => v.last?.phase?.startsWith('hq-door-out') === true && v.last?.status === 'done';
// The HQ front door (in and out) and Jerico's cupboard (search and open), each the target of several phases.
const HQ_DOOR = [2551, 3320] as const;
const JERICO_CUPBOARD = [2611, 3326] as const;

export default questSteps(ID, {
    name: 'biohazard',
    description:
        'Biohazard: Elena, Jerico (bird feed, pigeons), the wall, the HQ stew and gown, the distillator, the vials via Rimmington to Varrock and Guidor, Elena, King Lathas.',
    fails: { max: 3 },
    // The quest tab and the story's key items and events; the vial errands and walking cycles do not count.
    flags: {
        feed: 'Bird feed',
        fed,
        poisoned,
        gown: hasGown,
        distillator: hasDistillator,
        vials: allVials,
        guidor: guidorDone,
        reported,
    },
    steps: [
        stage(
            questOn,
            // --- the finish: Elena, then King Lathas ---
            talk('lathas', who('King Lathas', [2578, 3293, 2, 1]), [guidorDone, reported], { ch: ['understand'] }),
            talk('elena-report', who('Elena', [2592, 3337, 2]), [guidorDone, not(reported)]),
            // --- Guidor in Varrock: priest gown and robe worn, the vials back from the errand boys ---
            talk(
                'guidor',
                who('Guidor', [3285, 3381, 2]),
                [not(guidorDone), allVials, paper.some, priestWorn, not(nearChem)],
                {
                    ch: ['assistance', 'pupil Elena', 'Elena wanted'],
                },
            ),
            open(
                'guidor-door',
                'Door',
                [3284, 3382],
                [not(guidorDone), allVials, priestWorn, xIn(3283, 3300), not(just('guidor-door', 'guidor'))],
                { on: [3282, 3382], skip: 3 },
            ),
            // raw: the base sets no fail options here, and the plan's default max would add one.
            raw(c =>
                wearPhase(
                    'wear-priest',
                    [
                        { name: 'Priest gown', id: 426 },
                        { name: 'Priest gown', id: 428 },
                    ],
                    staged(c, allVials, not(priestWorn), paper.some),
                ),
            ),
            talk('get-devinci', who('DeVinci', [3274, 3390, 2]), [nearDonkey, ethanea.none, paper.some]),
            talk('get-hops', who('Hops', [3268, 3389, 2]), [nearDonkey, broline.none, paper.some]),
            talk('get-chancy', who('Chancy', [3270, 3391, 2]), [nearDonkey, honey.none, paper.some]),
            go('to-varrock', [3271, 3390], [paper.some, sample.some, not(anyVial), not(nearDonkey)], { tol: 4 }),
            // --- the errand boys outside the Chemist's house (Rimmington) ---
            talk('give-devinci', who('DeVinci', [2933, 3219, 2]), [paper.some, ethanea.some, not(nearDonkey)], {
                ch: ['ethanea|ethenea'],
            }),
            talk('give-hops', who('Hops', [2931, 3219, 2]), [paper.some, broline.some, not(nearDonkey)], {
                ch: ['sulphuric'],
            }),
            talk('give-chancy', who('Chancy', [2935, 3219, 2]), [paper.some, honey.some, not(nearDonkey)], {
                ch: ['liquid honey'],
            }),
            talk('chemist', who('Chemist', [2934, 3211, 2]), [sample.some, paper.none, anyVial], {
                ch: ['Elena.s friend', 'Guidor'],
            }),
            // The inventory view lags the crate search by a tick: a no-op walk lets it catch up before the next pick.
            go('settle-crate', { x: 2554, z: 3326, level: 1 }, [west, 'Key', just('crate')], { tol: 3 }),
            // --- the finish of the West trip: the distillator back to Elena (Kilron takes you over the wall) ---
            talk('elena-distillator', who('Elena', [2592, 3337, 2]), [east, hasDistillator]),
            go('settle-exit-up', { x: 2549, z: 3326, level: 1 }, [leaving(1), exitStep], { tol: 8 }),
            go('settle-exit-stairs', [2545, 3325], [leaving(0), just('hq-stairs-down')], { tol: 6 }),
            go('settle-exit-door', [2551, 3316], [leaving(0), doorOutDone], { tol: 8 }),
            // The stairs room (2542-2546) is walled off from the kitchen by a door the long walk to the front door gets stuck in.
            go(
                'hq-kitchen',
                [2547, 3325],
                [leaving(0), inBox(2541, 2546, 3320, 3334), not(just('hq-stairs-down', 'hq-kitchen'))],
                { tol: 1 },
            ),
            open(
                'hq-door-out-a',
                'Door',
                [2551, 3322],
                [west, hasDistillator, not(just('hq-door-out-a')), floor(0), inHQ, any(xIn(2547), just('hq-kitchen'))],
                { on: HQ_DOOR, skip: 3 },
            ),
            open(
                'hq-door-out-b',
                'Door',
                [2551, 3322],
                [west, hasDistillator, just('hq-door-out-a'), lastFailed, floor(0), inHQ, xIn(2547)],
                { on: HQ_DOOR, skip: 3 },
            ),
            stairs('hq-stairs-down', 'Staircase', 'Climb-down', [2544, 3325, 1, 1], [leaving(1), xIn(-Infinity, 2546)]),
            open('hq-door-up', 'Door', [2548, 3325, 1, 1], [leaving(1), xIn(2547, 2551)], { on: [2547, 3325, 1] }),
            open('gate-out', 'Gate', [2552, 3326, 1, 1], [leaving(1), xIn(2552), not(just('gate-out'))], {
                on: [2551, 3326, 1],
                skip: 3,
            }),
            talk('kilron', who('Kilron', [2556, 3266, 2]), [west, hasDistillator, not(exitStep)], { ch: ['Yes I do'] }),
            search(
                'crate',
                'Crate',
                [2554, 3326, 1, 1],
                [
                    west,
                    'Key',
                    not(hasDistillator),
                    floor(1),
                    any(xIn(2551), just('gate')),
                    not(just('crate', 'settle-crate')),
                ],
                { on: [2554, 3327, 1], expect: 'distillator' },
            ),
            open(
                'gate',
                'Gate',
                [2550, 3326, 1, 1],
                [west, 'Key', not(hasDistillator), floor(1), xIn(-Infinity, 2550), not(just('gate'))],
            ),
            talk(
                'sick-mourner',
                who('Mourner', [2549, 3326, 2, 1]),
                [gownWorn, west, '!Key', not(hasDistillator), any(inHQ, floor(1))],
                { ch: ['hold your breath'] },
            ),
            open(
                'hq-door',
                'Door',
                [2551, 3318],
                [gownWorn, west, '!Key', not(hasDistillator), not(inHQ), floor(0), not(just('hq-door'))],
                { on: HQ_DOOR },
            ),
            // raw: no fail options in the base either (see wear-priest).
            raw(c => wearPhase('wear-gown', ["Doctors' gown"], staged(c, west, held("Doctors' gown")))),
            open('nurse-door', 'Door', [2520, 3275], [nurse, not(inHut), not(just('nurse-door'))], {
                on: [2519, 3275],
                skip: 4,
            }),
            search('nurse-search', 'Cupboard', [2518, 3276], [nurse, not(just('nurse-open'))], {
                on: [2517, 3276],
                expect: 'find a',
                skip: 6,
            }),
            // The opened cupboard shows its Search option some 15 s late: Nurse Sarah's chat fills the time.
            talk('nurse-talk', who('Nurse Sarah', [2517, 3274]), [nurse, just('nurse-open')], { skip: 3 }),
            open('nurse-open', 'Cupboard', [2518, 3276], [nurse, not(just('nurse-open'))], {
                on: [2517, 3276],
                skip: 6,
            }),
            op(
                'fence',
                'Fence',
                'Climb-over',
                [2541, 3333],
                [west, 'Rotten apples', not(inDining), not(just('fence'))],
                {
                    on: [2541, 3331],
                },
            ),
            use(
                'poison',
                'Rotten apples',
                'Cauldron',
                [2543, 3331],
                [west, 'Rotten apples', any(inDining, just('fence'))],
                {
                    expect: 'dissolves into the stew',
                },
            ),
            get(
                'apple',
                [2535, 3333, 4],
                [{ item: 'Rotten apples', count: 1 }],
                [west, '!Rotten apples', not(poisoned)],
            ),
            // Omart's chat closes (if_close, a rope throw) before the crossing question, which opens as a new dialog.
            cont('omart-cross', [east, released, any(just('omart'), dialogOpen)], {
                ch: ['lets do it|let.s do it'],
                skip: 3,
            }),
            talk('omart', who('Omart', [2559, 3267, 2]), [east, released], { skip: 4 }),
            item('release', 'Pigeon cage', 'Open', [east, fed, not(released), 'Pigeon cage'], {
                at: [2565, 3304],
                expect: 'fly towards',
            }),
            use('feed', 'Bird feed', 'Watchtower', [2565, 3304], [east, 'Bird feed', 'Pigeon cage'], {
                expect: 'do not seem to notice',
            }),
            get(
                'cage',
                [2618, 3324, 4],
                [{ item: 'Pigeon cage', count: 1 }],
                [east, 'Bird feed', '!Pigeon cage', not(released)],
            ),
            stage(
                [jericoStage, spokeJerico],
                search('cupboard-search', 'Cupboard', [2612, 3326], { on: JERICO_CUPBOARD, skip: 6 }),
                open('cupboard-open', 'Cupboard', [2612, 3326], { on: JERICO_CUPBOARD, skip: 6 }),
            ),
            talk('jerico', who('Jerico', [2612, 3324, 2]), [jericoStage, not(spokeJerico)]),
        ),
        talk('elena-start', who('Elena', [2592, 3337, 2]), [not(begun(ID)), east], { ch: ['retrieve it'] }),
    ],
});
