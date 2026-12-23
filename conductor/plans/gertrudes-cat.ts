// Gertrude's Cat (quest id fluffs; server/content/scripts/quests/quest_fluffs/; route: wiki/quests/gertudes-cat.md).
// Start save: lib:gertrudes-cat-start (150 coins, bucket of milk, raw sardine).
// The quest tab shows only none/started/done, so the stages ride on held items, the floor, the dialog history and
// this run's phase runs: paid (the boy's payment page, or his "Weren't you listening?" once paid), milk fed (the
// Bucket of milk gone), sardine fed (the Seasoned sardine gone too), kitten found (held), kitten returned (gone again
// after return-kitten ran, or every crate searched with no kitten found).
import type { PlanView } from '@conductor/lib/plan';
import {
    all,
    any,
    begun,
    down,
    finished,
    floor,
    get,
    give,
    lastDone,
    mix,
    not,
    open,
    questSteps,
    did,
    ran,
    said,
    stage,
    started,
    talk,
    task,
    up,
    who,
} from '@conductor/plans/lib/quest-steps';
import interact from '@conductor/tasks/interact';
import wait from '@conductor/tasks/wait';

const ID = 'fluffs';
const GERTRUDE = who('Gertrude', [3151, 3410, 4]);
const CAT = 'Gertrudes cat';
const CAT_AT = [3306, 3512, 4, 1] as const;
const LADDER = [3309, 3509] as const;
const LADDER_UP = [3309, 3509, 1, 1] as const;
const DOOR = [3150, 3414, 2] as const;
const DOOR_TILE = [3150, 3412] as const;
const MILK = 'Bucket of milk';
const SEASONED = 'Seasoned sardine';
const KITTEN = "Fluffs' kitten";
const crates: [number, number][] = [
    [3305, 3500],
    [3310, 3499],
    [3307, 3507],
    [3303, 3506],
    [3298, 3514],
    [3311, 3511],
];
const crateName = (i: number) => `crate-${i}`;

// Her door shut reads as Gertrude unreachable (the door: wiki/quests/gertudes-cat.md).
const gertrudeReachable = (v: PlanView) => v.state.nearbyNpcs.some(n => n.name === 'Gertrude' && n.reachable === true);
// The boy's payment page, or his answer to a talk once paid (quest_fluffs.rs2, fluffs_boy_dialogue).
const paid = said(/give the lad 100 coins|Weren't you listening/i);
// The sardine fed and no kitten in the pack: the crates' stage, or the kitten already returned.
const fed = all(`!${MILK}`, `!${SEASONED}`, `!${KITTEN}`);
// One crate of six holds the kitten while the sardine is fed, so all six searched with none held means it went back.
const cratesSearched = all(...crates.map((_, i) => ran(crateName(i)).some));
const kittenBack = all(fed, any(did('return-kitten').some, cratesSearched));

export default questSteps(ID, {
    name: 'gertrudes-cat',
    description:
        "Gertrude's Cat: season a sardine, pay Shilop, feed Fluffs upstairs at the lumber yard, search the crates, return the kitten.",
    defaults: { onFail: 'retry', maxFails: 3 },
    flags: { seasoned: SEASONED, paid, milk: MILK, kitten: KITTEN, up: floor(1), back: kittenBack },
    steps: [
        stage(
            not(begun(ID)),
            get('leaves', [3153, 3400, 6], ['Doogle leaves'], ['!Doogle leaves', `!${SEASONED}`]),
            mix('season', 'Doogle leaves', 'Raw sardine', SEASONED, `!${SEASONED}`),
            open('open-door', 'Door', DOOR, not(gertrudeReachable), { on: DOOR_TILE }),
            talk('start', GERTRUDE, { ch: ['Well, I suppose I could'] }),
        ),
        stage(
            started(ID),
            talk('pay', who('^(Shilop|Wilough)$', [3217, 3432, 5]), [not(paid), MILK], {
                ch: ['What will make you tell me', "Okay then, I'll pay"],
            }),
            // --- upstairs: the milk, then the sardine ---
            up('climb-up', LADDER, [floor(0), any(all(paid, MILK), all(`!${MILK}`, SEASONED))], { until: floor(1) }),
            give('feed-milk', CAT, MILK, CAT_AT, [floor(1), paid, MILK]),
            give('feed-sardine', CAT, SEASONED, CAT_AT, [floor(1), `!${MILK}`, SEASONED]),
            // --- downstairs: the crates, until the kitten is in the pack ---
            stage(
                [fed, not(kittenBack)],
                down('climb-down', LADDER_UP, floor(1), { until: floor(0) }),
                ...crates.map(([x, z], i) =>
                    task(
                        crateName(i),
                        interact,
                        {
                            target: 'npc',
                            name: '^Crate$',
                            option: '^Search$',
                            expect: '^You find',
                            tile: { x, z },
                            at: { x, z: z - 1, level: 0, tolerance: 2 },
                        },
                        ran(crateName(i)).none,
                        { skip: 8 },
                    ),
                ),
            ),
            // --- the kitten back upstairs, then Gertrude ---
            up('climb-up-2', LADDER, [floor(0), KITTEN], { until: floor(1) }),
            give('return-kitten', CAT, KITTEN, CAT_AT, [floor(1), KITTEN]),
            stage(
                kittenBack,
                down('climb-down-2', LADDER_UP, floor(1), { until: floor(0) }),
                open('open-door-2', 'Door', DOOR, not(gertrudeReachable), { on: DOOR_TILE }),
                // The quest tab shows it done some ticks after Gertrude's last page.
                task('complete', wait, { ticks: 20, orFail: true }, lastDone('finish'), { until: finished(ID) }),
                talk('finish', GERTRUDE),
            ),
        ),
    ],
});
