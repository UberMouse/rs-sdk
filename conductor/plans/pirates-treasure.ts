// Pirate's Treasure (quest id hunt; server/content/scripts/quests/quest_hunt). Redbeard Frank (Port Sarim pub) wants Karamjan rum.
// Wydin hires you only while wearing a white apron (job needs hunt = 1), so: Frank, apron on, Wydin's job, boat to Karamja.
// On Karamja: Luthas (employment), rum from the Karamja Wines shop, rum into the plantation crate, 10 bananas on it, Luthas pays
// (crate_rum -> 2: the rum rides to Wydin's back room, no customs search since the pack is empty of rum). Boat back, open
// Wydin's back door (apron worn), search the back crate for the rum, rum to Frank for the chest key, Blue Moon Inn chest upstairs
// (3218,3396 level 1) gives the message, Read it, Dig at (2999,3383) in Falador park.
import type { PlanView } from '@conductor/lib/plan';
import { chebyshev } from '@conductor/lib/util';
import { at, F, itemOp, one } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    begun,
    buy,
    type Cond,
    fight,
    floor,
    inv,
    not,
    op,
    posX,
    posZ,
    questSteps,
    ran,
    raw,
    stage,
    staged,
    started,
    talk,
    use,
    wear,
    who,
} from '@conductor/plans/lib/quest-steps';

const ID = 'hunt';
const mainland = all(posX.gt(3000), floor(0));
const karamja = all(posX.lt(2990), floor(0));
const rum = inv('Karamjan rum');
const bananas = inv('Banana');
const MSG = 'Pirate message';
const R = F(6);
const gangplank = (name: string, x: number, z: number, when: Cond) =>
    op(name, 'Gangplank', /Cross/, undefined, when, { on: [x, z, 1] });

// Banana trees at the Karamja plantation (2x2 locs, five bananas each, then empty for a while).
const TREES = [
    [2912, 3161],
    [2909, 3161],
    [2912, 3158],
    [2909, 3158],
    [2909, 3164],
    [2912, 3164],
] as const;

const gardenerNear = (v: PlanView) =>
    (v.state.nearbyNpcs ?? []).some(n => /^Gardener$/.test(n.name) && chebyshev(n, { x: 2999, z: 3383 }) <= 10);
const frank = who(/Redbeard Frank/, [3053, 3250, 3]);
const luthas = who('Luthas', [2939, 3154, 3]);
const CRATE = [2943, 3152, 2] as const;

export default questSteps(ID, {
    name: 'pirates-treasure',
    description:
        "Pirate's Treasure: Frank, apron + Wydin's job, boat to Karamja, rum and bananas in Luthas's crate, back to Wydin's crate, key, Blue Moon chest, dig in Falador park.",
    fails: { skip: 6 },
    // The quest tab and the phases that have run once each, in quest order; the banana and rum fetching is not progress.
    progress: v =>
        [v.quest(ID), ...['apron', 'job', 'luthas', 'pay', 'door', 'read'].map(p => (ran(p).some(v) ? p : ''))].join(
            '|',
        ),
    steps: [
        ...['', '-b'].map(sfx =>
            stage(
                [MSG, ran('read').some],
                fight(`gardener${sfx}`, '^Gardener$', [2999, 3383, 10], gardenerNear, {
                    skip: 6,
                    p: { skill: 'Strength', allowMaxed: true, food: ['Swordfish'], maxLevelGap: 10 },
                    until: not(gardenerNear),
                }),
                // `item` anchors its option; the base sends 'Dig' as written.
                raw(c =>
                    itemOp(`dig${sfx}`, '^Spade$', 'Dig', staged(c, not(gardenerNear)), R, {
                        at: at(2999, 3383, 1, 0),
                    }),
                ),
            ),
        ),
        // `item` anchors its option; the base sends 'Read' as written.
        raw(itemOp('read', '^Pirate message$', 'Read', all(MSG, ran('read').none), R)),
        use('chest', 'Chest key', 'Chest', [3219, 3396, 0, 1], 'Chest key', { unreachable: true }),
        stage(
            [started(ID), mainland],
            talk('frank-rum', frank, rum.some, { ch: ['Ok thanks'] }),
            op('take-rum', 'Crate', /Search/, [3010, 3206, 2], [ran('crate-rum').some, ran('door').some, rum.none], {
                until: rum.some,
                on: [3009, 3207],
                ch: ['^No'],
            }),
            op('door', 'Door', /Open/, undefined, [ran('pay').some, ran('door').none], { on: [3012, 3204] }),
        ),
        // Boat back from Karamja.
        gangplank('cross-back', 3031, 3217, all(floor(1), posX.gt(3000), posZ.lt(3300))),
        stage(
            karamja,
            talk('sail-back', who(/Customs officer/, [2956, 3146, 8]), [started(ID), ran('pay').some], {
                ch: ['Can I journey', 'Search away', '^Ok'],
                p: { travels: true },
            }),
            talk('pay', luthas, [ran('crate-banana').some, bananas.none, ran('pay').none], { ch: ['Thank you'] }),
            use(
                'crate-banana',
                'Banana',
                'Crate',
                CRATE,
                ['Banana', ran('crate-rum').some, any(bananas.ge(10), ran('crate-banana').some)],
                { skip: 12 },
            ),
            TREES.map(([x, z]) =>
                op(
                    `bananas-${x}-${z}`,
                    'Banana Tree',
                    /Search/,
                    [2911, 3162, 6],
                    [ran('crate-rum').some, ran('crate-banana').none, bananas.lt(10), ran(`bananas-${x}-${z}`).lt(5)],
                    { skip: 12, on: [x, z] },
                ),
            ),
            use('crate-rum', 'Karamjan rum', 'Crate', CRATE, [rum.some, ran('luthas').some]),
            buy('buy-rum', 'Zambo', { x: 2925, z: 3143 }, one('Karamjan rum'), [
                ran('luthas').some,
                rum.none,
                ran('crate-rum').none,
            ]),
            talk('luthas', luthas, [started(ID), ran('luthas').none], { ch: ['Could you offer me employment'] }),
        ),
        // Deck of Karamja after the first sailing.
        gangplank('cross-out', 2956, 3144, all(floor(1), posX.lt(2990))),
        stage(
            [started(ID), mainland],
            talk('sail-out', who(/Captain Tobias/, [3028, 3216, 3]), [ran('job').some, ran('luthas').none], {
                ch: ['Yes please'],
                p: { travels: true },
            }),
            talk('job', who(/Wydin/, [3014, 3204, 3]), [ran('apron').some, ran('job').none], { ch: ['job'] }),
        ),
        wear('apron', ['White apron'], [started(ID), 'White apron']),
        talk('frank-start', frank, not(begun(ID)), { ch: ['in search of treasure'] }),
    ],
});
