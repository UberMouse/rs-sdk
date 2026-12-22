// Eadgar's Ruse (server/content/scripts/quests/quest_eadgar; id eadgar, varp eadgar_quest 10..100, 110 done).
// Start: Death Plateau and Troll Stronghold done with Mad Eadgar freed (the troll-stronghold plan frees him), Herblore 31.
// Iron Man safe: the pineapple, vodka and vial are bought, the grain picked, the chickens and the Ranarr herb dropped by
// kills, the logs, pestle and food banked.
// Routes: the secret path (lib/troll-path.ts), then the Secret Door (2827,3647) into the prison, or the pass cave and the
// ridge to the cave entrance (2892,3672) with Protect from Missiles on.
import { fishHealing, fishPattern } from '@conductor/lib/food';
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import { journalReadBlocker } from '@conductor/lib/journal-memory';
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import {
    all,
    any,
    bank,
    buy,
    cont,
    dialogOpen,
    fight,
    floor,
    go,
    inBox,
    inCombat,
    inv,
    mix,
    not,
    op,
    posX,
    posZ,
    questSteps,
    ran,
    stack,
    talk,
    tally,
    task,
    use,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import { beat, story } from '@conductor/plans/lib/story';
import { climbed, pathNorth, pathSouth } from '@conductor/plans/lib/troll-path';
import firemaking from '@conductor/tasks/firemaking';
import herblore from '@conductor/tasks/herblore';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import journal from '@conductor/tasks/journal';
import pick from '@conductor/tasks/pick';
import prayer from '@conductor/tasks/prayer';

const ID = 'eadgar';
const FOOD = fishHealing(10);
const NO_THANKS = { ch: ['No thanks'] };
const TOOLS = ['Coins', 'Pestle and mortar', 'Tinderbox', 'Knife', 'Willow logs'];

// --- the quest's stage, from its journal as last read (the quest tab shows only red, yellow, green) ---
const STAGE_MARKS: [number, RegExp][] = [
    [100, /unlocked the storeroom|sneak in and get some goutweed/],
    [90, /Troll Cook told me the key to the storeroom/],
    [87, /got Eadgar's fake man/],
    [86, /fetched the parrot back/],
    [85, /made the Troll potion and gave it to Mad Eadgar/],
    [80, /gave Eadgar everything he needed/],
    [70, /fake human to give the Troll Cook/],
    [60, /hid the parrot under the rack/],
    [50, /got the parrot Eadgar wanted/],
    [30, /Mad Eadgar has a plan/],
    [20, /tasty human/],
];
const stageOf = tally(v => {
    if (v.questDone(ID)) return 110;
    if (v.quest(ID) === 'none') return 0;
    return STAGE_MARKS.find(([, re]) => v.journalSays(ID, re) === true)?.[0] ?? 10;
});
const past = stageOf.ge;

// --- items: each `got` holds for what was made of it too ---
const chunks = inv('Pineapple chunks');
const alco = inv('Alco-chunks');
const ranarr = inv('Ranarr weed');
const herb = inv('Herb');
const grain = inv('Grain');
const key = inv('Storeroom key');
const gotPotion = any(past(85), 'Troll potion');
const gotGround = any(gotPotion, 'Ground thistle');
const gotDried = any(gotGround, 'Dried thistle');
const gotUnf = any(gotPotion, 'Unfinished potion');
const gotParrot = any(past(50), 'Drunk parrot');

// --- places ---
const inside = posZ.ge(10000);
const prison = all(inside, floor(0));
const kitchen = all(inside, floor(1));
const cave = all(inside, floor(2), posX.ge(2880));
const plateau = all(floor(0), posX.ge(2878), posZ.ge(3660), posZ.lt(3700));
const south = all(v => v.floor <= 1, posZ.lt(3550), posX.gt(2822));
const outside = all(floor(0), not(inside));
const mountain = all(
    outside,
    any(posZ.ge(3612), climbed('rocks-1')),
    not(plateau),
    not(all(posX.le(2822), posZ.lt(3612))),
);
const ridgeStart = inBox(2904, 2916, 3678, 3692, 0);
// Coming back south the Thrower Trolls north of the ridge start keep the bot in combat, and a task cannot start in combat:
// the crossing is one walk on, through the pass cave, with Protect from Missiles on until the bot is out of their reach.
const ridgeBack = all(outside, posX.ge(2880), posZ.ge(3640));
const atSecretDoor = all(posX.le(2840), posZ.ge(3640));

const MISSILES = 'Protect from Missiles';
const missiles = (v: PlanView) => prayerActive(v.state, prayerIndex(MISSILES) ?? -1);
const prayerPoints = (v: PlanView) => v.state.skills.find(k => k.name === 'Prayer')?.level ?? 0;
const trollOnMe = (v: PlanView) =>
    v.state.nearbyNpcs.some(m => /^(Mountain|Thrower) Troll$/.test(m.name) && m.inCombat && m.distance <= 8);

const SANFEW = who('Sanfew', [2897, 3426, 2, 1]);
const EADGAR = who('Eadgar', [2890, 10086, 4, 2]);
const BURNTMEAT = who('Burntmeat', [2844, 10057, 2, 1]);
const PETE = who('Parroty Pete', [2611, 3285, 3]);
const RACK = [2828, 10095, 2] as const;
const rackTile = { on: [2828, 10096] as const };
const DRAWERS = [2852, 10050, 1, 1] as const;
const FUNCH = { x: 2493, z: 3488 };
const FARM = { x: 2648, z: 3347 };

const FIGHT = { skill: 'Strength', allowMaxed: true } as const;

const tale = story({ south, prison, kitchen, cave, plateau }, [
    // --- the errands, before the story asks for them: near Taverley, the gnomes and Ardougne ---
    // Little food: the pack will hold grain, chickens, chunks and potion parts.
    beat(
        'supplies',
        any(
            past(60),
            all('Pestle and mortar', 'Tinderbox', stack(/logs$/i).ge(2), v => v.inv(fishPattern(FOOD)) >= 3),
            gotGround,
        ),
        undefined,
        bank('supplies', undefined, {
            keep: TOOLS,
            take: [
                { item: 'Willow logs', count: 2, upTo: true },
                ...FOOD.map(item => ({ item, count: 3, upTo: true, fillTo: { items: FOOD, count: 3 } })),
                { item: 'Coins', count: 300, upTo: true },
            ],
        }),
    ),
    // Its phase leads the plan (below): a Prayer refill comes before anything else.
    beat(
        'altar',
        any(past(100), v => prayerPoints(v) >= 30),
        undefined,
    ),
    beat(
        'funch',
        any(gotParrot, chunks.some, alco.some, 'Pineapple'),
        undefined,
        // Funch's shop is on the Stronghold's first floor, which the shop task's `at` cannot name (no level).
        go('funch-walk', { ...FUNCH, level: 1 }, not(within(FUNCH.x, FUNCH.z, 5, 1)), { tol: 3 }),
        buy(
            'funch',
            'Heckel Funch',
            FUNCH,
            [
                { item: 'Pineapple', count: 1 },
                { item: 'Vodka', count: 1 },
            ],
            { retry: 3 },
        ),
    ),
    beat(
        'chunks',
        any(gotParrot, chunks.some, alco.some),
        undefined,
        task('chunks', items, {
            combine: { use: '^Knife$', on: '^Pineapple$', choice: 'Dice', product: '^Pineapple chunks$' },
        }),
    ),
    // Each of Pete's two questions sets one dialog bit the Alco-chunks need ("It's very nice" sets neither).
    beat(
        'pete',
        any(gotParrot, alco.some, all(ran('pete').some, ran('pete-b').some)),
        undefined,
        talk('pete', PETE, ran('pete').none, { ch: ['When did you add it'], retry: 3 }),
        talk('pete-b', PETE, ran('pete').some, { ch: ['What do you feed them'], retry: 3 }),
    ),
    beat('alco', any(gotParrot, alco.some), undefined, mix('alco', 'Pineapple chunks', 'Vodka', 'Alco-chunks')),
    beat(
        'catch',
        gotParrot,
        undefined,
        use('catch', 'Alco-chunks', 'Aviary Hatch', [2611, 3285, 2], { on: [2611, 3287], retry: 3 }),
    ),
    beat(
        'vial',
        any(gotUnf, 'Vial of water'),
        undefined,
        buy('vial', 'Aemad', { x: 2614, z: 3293 }, [{ item: 'Vial of water', count: 1 }], { retry: 3 }),
    ),
    beat(
        'druids',
        any(gotUnf, ranarr.some, herb.some),
        undefined,
        fight('druids', 'Chaos druid', [2562, 3357, 13], {
            p: { ...FIGHT, food: FOOD, eatBelow: 0.5, loot: ['Herb'], maxLevelGap: 30 },
            until: any(herb.some, ranarr.some),
            retry: 6,
        }),
    ),
    beat(
        'identify',
        any(gotUnf, ranarr.some, herb.none),
        undefined,
        task('identify', herblore, { mode: 'clean' }, { skip: true, obtains: ['Ranarr weed'] }),
    ),
    beat('unf', gotUnf, undefined, task('unf', herblore, { mode: 'unfinished', herbs: ['ranarr'] })),
    // Last of the errands: ten grain and five chickens fill most of the pack.
    beat(
        'wheat',
        any(past(70), grain.ge(10)),
        undefined,
        // The wheat field is walled (the east side at x 2656 is closed): walk in through the farm's doors first.
        go('wheat-in', { x: 2649, z: 3347 }, not(within(FARM.x, FARM.z, 6)), { tol: 2, skip: 2 }),
        task('wheat', pick, { loc: 'Wheat', item: 'Grain', count: 10, area: { ...FARM, radius: 10 } }, { retry: 4 }),
    ),
    beat(
        'chickens',
        any(past(70), inv('Raw chicken').ge(5)),
        undefined,
        // They are in the hut's yard, south of the Death Plateau stile; a walk to them stops on its north side.
        op('chickens-stile', 'Stile', 'Climb-over', [2817, 3564, 1], inBox(2810, 2825, 3563, 3568, 0), { retry: 3 }),
        // The yard is behind the hut's back door: open it when the fight finds none reachable.
        op('chickens-door', 'Door', 'Open', [2820, 3556, 1], [within(2820, 3556, 5), v => v.lastFailed('chickens')], {
            on: [2820, 3557],
            skip: 4,
        }),
        fight('chickens', 'Chicken', [2818, 3561, 6], {
            p: { ...FIGHT, loot: ['Raw chicken'], respawnWaitTicks: 200 },
            until: inv('Raw chicken').ge(5),
            retry: 4,
        }),
    ),

    // --- the story: Sanfew, then Burntmeat and Eadgar send the player to each other ---
    beat('sanfew-start', past(10), 'south', talk('sanfew-start', SANFEW, { ch: ['more work', "I'll do it"] })),
    beat('burntmeat-1', past(20), 'kitchen', talk('burntmeat-1', BURNTMEAT, { ch: [] })),
    beat('eadgar-1', past(30), 'cave', talk('eadgar-1', EADGAR, NO_THANKS)),
    beat('eadgar-2', past(50), 'cave', talk('eadgar-2', EADGAR, NO_THANKS)),
    beat(
        'hide-parrot',
        past(60),
        'prison',
        use('hide-parrot', 'Drunk parrot', 'Rack', RACK, { ...rackTile, expect: 'hide the parrot' }),
    ),
    beat('eadgar-3', past(70), 'cave', talk('eadgar-3', EADGAR, NO_THANKS)),
    // The Troll potion: a thistle dried on a fire, ground, mixed into the Ranarr unfinished potion.
    beat(
        'thistle',
        any(gotDried, 'Troll thistle'),
        'plateau',
        task('thistle', interact, {
            target: 'npc',
            name: '^Thistle$',
            option: '^Pick$',
            at: { x: 2892, z: 3678, tolerance: 8 },
            expect: 'pick the Troll Thistle',
        }),
    ),
    beat(
        'burn',
        any(gotDried, ran('burn').some),
        'plateau',
        task('burn', firemaking, { logs: 'Willow logs', area: { x: 2892, z: 3680, radius: 8 } }),
    ),
    beat('dry', gotDried, 'plateau', use('dry', 'Troll thistle', 'Fire')),
    beat('grind', gotGround, undefined, mix('grind', 'Pestle and mortar', 'Dried thistle', 'Ground thistle')),
    // Tegid parts with his robe only once Eadgar has asked for it.
    beat(
        'tegid',
        any(past(80), 'Dirty robe'),
        'south',
        talk('tegid', who('Tegid', [2913, 3417, 3]), { ch: ["Sanfew won't"] }),
    ),
    beat('eadgar-4', past(80), 'cave', talk('eadgar-4', EADGAR, NO_THANKS)),
    beat('mix', gotPotion, undefined, mix('mix', 'Ground thistle', 'Unfinished potion', 'Troll potion', past(80))),
    beat('eadgar-5', past(85), 'cave', talk('eadgar-5', EADGAR, { ch: [] })),
    beat('rack-parrot', past(86), 'prison', op('rack-parrot', 'Rack', 'Search', RACK, rackTile)),
    beat('eadgar-6', past(87), 'cave', talk('eadgar-6', EADGAR, NO_THANKS)),
    beat('burntmeat-2', past(90), 'kitchen', talk('burntmeat-2', BURNTMEAT, { ch: ['where can I get some goutweed'] })),
    // The drawers close again by themselves after 300 ticks, so a second Open would shut them.
    beat(
        'drawers-open',
        any(past(100), key.some, ran('drawers-open').some),
        'kitchen',
        op('drawers-open', 'Kitchen Drawers', 'Open', DRAWERS, { on: [2852, 10049, 1] }),
    ),
    beat(
        'drawers-search',
        any(past(100), key.some),
        'kitchen',
        op('drawers-search', 'Kitchen Drawers', 'Search', DRAWERS, { on: [2852, 10049, 1] }),
    ),
    // The door shuts again behind the player: once unlocked it is opened again from the east side. A guard past it knocks
    // the player out to (2865,10088).
    beat(
        'storeroom-door',
        all(past(100), not(all(prison, posX.ge(2870), posX.le(2880)))),
        'prison',
        op('storeroom-door', 'Storeroom Door', 'Open', [2870, 10085, 1], { on: [2869, 10085] }),
    ),
    beat(
        'crate',
        any(v => v.questDone(ID), 'Goutweed'),
        'prison',
        op('crate', 'Goutweed Crate', 'Search', [2856, 10073, 1], { on: [2856, 10074] }),
    ),
    beat('sanfew-end', v => v.questDone(ID), 'south', talk('sanfew-end', SANFEW, { ch: [] })),
]);

const { isNext, nextAt, elsewhere } = tale;
const toStronghold = nextAt('prison', 'kitchen');
const toCave = nextAt('cave', 'plateau');
const north = any(toStronghold, toCave);
const southward = nextAt('south');

export default questSteps(ID, {
    name: 'eadgars-ruse',
    description:
        "Eadgar's Ruse: Sanfew, Burntmeat, Eadgar, the parrot (Ardougne zoo) under the prison rack, the scarecrow items, the Troll potion, the Fake man, the storeroom key and goutweed, Sanfew.",
    requires: { 'Herblore 31': v => v.level('Herblore') >= 31 },
    // The tools the tasks refuse to start without; the consumables come from the `supplies` beat, so a resumed run never
    // goes back to a bank for what the quest used up.
    kit: [{ item: 'Pestle and mortar' }, { item: 'Tinderbox' }, { item: 'Knife' }, { item: 'Coins', count: 300 }],
    progress: v => `${stageOf(v)}|${tale.next(v)}`,
    steps: [
        task(
            'journal-read',
            journal,
            { quest: ID },
            [
                v => v.questStarted(ID),
                not(inCombat),
                v => (v.journalAge(ID) ?? 1) >= 1,
                v => journalReadBlocker(v.state) === null,
            ],
            { skip: 6 },
        ),
        cont('dialog', dialogOpen, { skip: true }),
        op('altar', /^Altar/, /^Pray/, place('altar:east-ardougne').at({ tolerance: 2 }), isNext('altar'), { skip: 2 }),
        // Trolls that attack the bot are fought off before anything else (the quest clicks are refused in a fight).
        fight(
            'troll-defend',
            'Mountain Troll',
            [2890, 3675, 12],
            [floor(0), posZ.ge(3600), trollOnMe, not(dialogOpen)],
            {
                p: { ...FIGHT, food: FOOD, eatBelow: 0.6, maxLevelGap: 30 },
                until: not(trollOnMe),
                skip: 6,
            },
        ),
        // --- inside the stronghold ---
        // The Secret Door lands on the prison side; the way to the kitchen goes up the prison stairs and out through the
        // prison door (it opens for anyone past Troll Stronghold's prison stage), and back through it on the way out.
        op(
            'prison-door-in',
            'Prison Door',
            'Unlock',
            [2846, 10106, 1, 1],
            [not(toStronghold), inBox(2840, 2847, 10100, 10112, 1)],
            { on: [2848, 10107], skip: 3 },
        ),
        op(
            'prison-door-out',
            'Prison Door',
            'Unlock',
            [2850, 10106, 1, 1],
            [nextAt('kitchen'), inBox(2849, Infinity, 10100, 10112, 1)],
            { on: [2848, 10107], skip: 3 },
        ),
        // A walk keeps the bot's floor unless told another: these take the stairs.
        go('stairs-up', { x: 2844, z: 10056, level: 1 }, [nextAt('kitchen'), prison], { tol: 2, skip: 4 }),
        go('stairs-down', { x: 2870, z: 10085, level: 0 }, [nextAt('prison'), kitchen], { tol: 2, skip: 4 }),

        // --- between errands ---
        // Back down from Funch's floor before the next errand; grinding and mixing are done where the bot stands.
        go(
            'funch-down',
            { x: 2496, z: 3488, level: 0 },
            [inBox(2480, 2505, 3475, 3500, 1), not(isNext('funch', 'grind', 'mix'))],
            {
                tol: 2,
            },
        ),
        // The druids' tower door is locked (Thieving 82 picks it); the picked door stays open for a while.
        op(
            'druids-door',
            'Door',
            'Pick Lock',
            [2566, 3356, 1],
            [isNext('druids'), inBox(2552, 2575, 3350, 3362, 0), v => v.lastFailed('druids')],
            { on: [2565, 3356], skip: 4 },
        ),
        // Clean junk herbs fill the pack and the loot then fails ("no free reachable druid"): bank them, and take a banked
        // Ranarr weed if an earlier grind left one.
        bank(
            'junk-herbs',
            undefined,
            {
                keep: [
                    ...TOOLS,
                    ...FOOD,
                    'Vial of water',
                    'Drunk parrot',
                    'Ranarr weed',
                    'Herb',
                    'Unfinished potion',
                    'Troll potion',
                    'Grain',
                    'Raw chicken',
                    'Alco-chunks',
                    'Pineapple chunks',
                    'Vodka',
                    'Pineapple',
                ],
                take: [{ item: 'Ranarr weed', count: 1, upTo: true }],
            },
            any(
                all(
                    isNext('druids'),
                    any(v => v.free < 4, ran('junk-herbs').none),
                ),
                all(isNext('wheat', 'chickens'), v => v.free < 4, grain.lt(10)),
            ),
        ),

        ...tale.steps,

        // --- the ridge to and from the cave plateau, Protect from Missiles on ---
        task('ridge-off', prayer, { off: [MISSILES] }, [toCave, plateau, not(ridgeStart), missiles]),
        task('ridge-off-r', prayer, { off: [MISSILES] }, [not(toCave), not(ridgeBack), missiles]),
        go('ridge-cross', { x: 2892, z: 3674, level: 0 }, [toCave, ridgeStart, missiles], { tol: 2, skip: 4 }),
        task('ridge-on', prayer, { on: [MISSILES] }, [toCave, ridgeStart, not(missiles)]),
        go('ridge-cross-r', { x: 2897, z: 3531, level: 0 }, [not(toCave), ridgeBack, missiles], {
            tol: 3,
            p: { flee: true },
            skip: 6,
        }),
        task('ridge-on-r', prayer, { on: [MISSILES] }, [not(toCave), plateau, not(missiles)]),
        op('cave-in', 'Cave Entrance', 'Enter', [2892, 3670, 2], [nextAt('cave'), plateau], { on: [2892, 3672] }),
        op('cave-out', 'Cave Exit', 'Exit', [2892, 10074, 2, 2], [cave, elsewhere('cave')], { on: [2892, 10072, 2] }),
        op('stronghold-out', 'Exit', 'Open', [2824, 10051, 2, 0], [inside, not(cave), elsewhere('prison', 'kitchen')], {
            on: [2823, 10048],
        }),
        op('secret-door', 'Secret Door', 'Open', [2827, 3645, 1], [toStronghold, mountain, atSecretDoor], {
            on: [2827, 3647],
        }),
        go('to-secret-door', { x: 2827, z: 3645, level: 0 }, [toStronghold, mountain, not(atSecretDoor)], {
            tol: 2,
            skip: 4,
        }),
        go('to-ridge', { x: 2910, z: 3683, level: 0 }, [toCave, mountain, not(ridgeStart)], { tol: 2, skip: 4 }),

        // --- between Burthorpe and the mountain ---
        go('to-burthorpe-n', { x: 2897, z: 3531, level: 0 }, [north, south, posZ.lt(3520)], { tol: 3 }),
        ...pathNorth(north),
        go(
            'to-taverley',
            { x: 2897, z: 3430, level: 0 },
            [southward, floor(0), posX.gt(2822), posZ.lt(3566), posZ.gt(3440)],
            { tol: 3 },
        ),
        ...pathSouth(southward, {
            if: any(
                all(ridgeStart, not(missiles)),
                all(posX.ge(2870), posZ.ge(3612), not(inside), not(plateau), not(ridgeStart)),
            ),
            skip: 4,
        }),
    ],
});
