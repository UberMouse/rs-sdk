// Eadgar's Ruse (server/content/scripts/quests/quest_eadgar; id eadgar, varp eadgar_quest 10..100, 110 done).
// Start: Death Plateau and Troll Stronghold done with Mad Eadgar freed (the troll-stronghold plan frees him), Herblore 31.
// Iron Man safe: everything an errand gets is taken from the bank when it holds it (the Drunk parrot can be caught long
// before the quest, and banked), else bought (pineapple, vodka, vial), picked (grain) or dropped by kills (chickens,
// Ranarr herb). The logs, pestle and food are banked.
// Routes: up by the secret path (lib/troll-path.ts) and the Secret Door (2827,3647) into the Stronghold, and from there
// through it to the cave: no way goes near a Thrower Troll. Down by Falador Teleport when the pack holds its runes,
// else the same way back on foot.
import { fishHealing, fishPattern, foodOf } from '@conductor/lib/food';
import { isAttacked } from '@conductor/lib/interrupts';
import { journalReadBlocker } from '@conductor/lib/journal-memory';
import { retryUnhurt } from '@conductor/lib/on-fail';
import { phase, type PlanView } from '@conductor/lib/plan';
import { topUp } from '@conductor/plans/lib/phases';
import { banked, free, heldId, seesLoc } from '@conductor/plans/lib/quest-facts';
import { eatUp } from '@conductor/plans/lib/quest-moves';
import {
    all,
    any,
    bank,
    buy,
    type Cond,
    cont,
    dialogOpen,
    did,
    fight,
    fightOff,
    floor,
    go,
    inBox,
    inv,
    just,
    mix,
    not,
    op,
    posX,
    posZ,
    questSteps,
    raw,
    staged,
    talk,
    tally,
    task,
    use,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import { fightsBot } from '@conductor/plans/lib/view';
import { beat, story } from '@conductor/plans/lib/story';
import { boots, bootsAtHut, toHut, climbed, pathNorth, pathSouth } from '@conductor/plans/lib/troll-path';
import bankTask from '@conductor/tasks/bank';
import firemaking from '@conductor/tasks/firemaking';
import goutweed, { inRoom as storeroom } from '@conductor/tasks/goutweed';
import herblore, { HERBS } from '@conductor/tasks/herblore';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import journal from '@conductor/tasks/journal';
import pick from '@conductor/tasks/pick';
import { CLIMBING_BOOTS, PINEAPPLE_CHUNKS } from '@conductor/plans/lib/named';

const ID = 'eadgar';
const FOOD = fishHealing(10);
const FOOD_ITEM = fishPattern(FOOD);
// Under this many HP the bot eats before going on: more than any walk on these routes costs.
const HP_FLOOR = 70;
const RUNES = ['Law rune', 'Air rune', 'Water rune'];
const NO_THANKS = { ch: ['No thanks'] };
/** The logs Eadgar takes, in his order, the cheapest first (quest_eadgar.rs2, eadgar_scarecrow_items), with the level each burns at. */
const LOGS: readonly [name: string, firemaking: number][] = [
    ['Logs', 1],
    ['Oak logs', 15],
    ['Willow logs', 30],
    ['Maple logs', 45],
    ['Yew logs', 60],
    ['Magic logs', 75],
];
const LOG_NAMES = LOGS.map(([name]) => name);
/** Those the bot can also burn: he takes the cheapest held, so the fire gets what is left. */
const burnable = (v: PlanView) => LOGS.filter(([, level]) => v.level('Firemaking') >= level).map(([name]) => name);
const TOOLS = ['Coins', 'Pestle and mortar', 'Tinderbox', 'Knife'];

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
const chunks = inv(PINEAPPLE_CHUNKS);
const alco = inv('Alco-chunks');
const ranarr = inv('Ranarr weed');
const grain = inv('Grain');
const key = inv('Storeroom key');
const gotPotion = any(past(85), 'Troll potion');
const gotGround = any(gotPotion, 'Ground thistle');
const gotDried = any(gotGround, 'Dried thistle');
const gotUnf = any(gotPotion, 'Unfinished potion');
const gotParrot = any(past(50), 'Drunk parrot');
const gotAlco = any(gotParrot, alco.some);

// --- places ---
const inside = posZ.ge(10000);
const prison = all(inside, floor(0));
const kitchen = all(inside, floor(1));
const cave = all(inside, floor(2), posX.ge(2880));
const drawersOpen = seesLoc('Kitchen Drawers', { at: [2852, 10049], offers: 'Search' });
// Every grimy herb is named "Herb"; only a Ranarr is wanted, told by its id.
const GRIMY_RANARR = HERBS.find(h => h.key === 'ranarr')!.grimy;
const grimyRanarr = heldId(GRIMY_RANARR);
const fireNear = seesLoc('Fire', { within: 8 });
const inStore: Cond = v => storeroom(v.floor, v.x, v.z);
const plateau = all(floor(0), posX.ge(2878), posZ.ge(3660), posZ.lt(3700));
const south = all(v => v.floor <= 1, posZ.lt(3550), posX.gt(2822));
/** Tenzing's hut and its yard, with the north side of the stile. */
const yard = inBox(2810, 2829, 3550, 3568, 0);
const outside = all(floor(0), not(inside));
const mountain = all(
    outside,
    any(posZ.ge(3612), climbed('rocks-1')),
    not(plateau),
    not(all(posX.le(2822), posZ.lt(3612))),
);
const atSecretDoor = all(posX.le(2840), posZ.ge(3640));
// An attacker or a fresh hit, never the bare combat flag: it stays up well after a fight (a walk in from the kitchen),
// and a journal read that waits for it leaves the plan with nothing to run.
const underAttack: Cond = v => isAttacked(v.state);
/** The Thrower Trolls stand out of reach on their ridge: the bot walks on. */
const trollOnMe = (v: PlanView) => fightsBot(v, /^Mountain Troll$/);

const SANFEW = who('Sanfew', [2897, 3426, 2, 1]);
const EADGAR = who('Eadgar', [2890, 10086, 4, 2]);
const BURNTMEAT = who('Burntmeat', [2844, 10057, 2, 1]);
const PETE = who('Parroty Pete', [2611, 3285, 3]);
const RACK = [2828, 10095, 2] as const;
const rackTile = { on: [2828, 10096] as const };
const DRAWERS = [2852, 10050, 1, 1] as const;
const FUNCH = { x: 2493, z: 3488 };
const FARM = { x: 2648, z: 3347 };

// What an errand has made or been given, kept in the pack when the junk is banked.
const ERRAND_ITEMS = [
    ...RUNES,
    // unworn in the pack, as a death may leave them
    CLIMBING_BOOTS,
    'Vial of water',
    'Drunk parrot',
    'Ranarr weed',
    'Unfinished potion',
    'Troll potion',
    'Grain',
    'Raw chicken',
    'Alco-chunks',
    PINEAPPLE_CHUNKS,
    'Vodka',
    'Pineapple',
];
/** What the story hands out or has made of them: a bot begun again without food banks none of it. */
const STORY_ITEMS = [
    'Troll thistle',
    'Dried thistle',
    'Ground thistle',
    'Dirty robe',
    'Fake man',
    'Storeroom key',
    'Goutweed',
];
/** What Eadgar's fake man is stuffed with: fifteen slots. */
const PACK_FILLERS = ['Grain', 'Raw chicken'];
// What the grain, the chickens and the rest of the story still use.
const LATE_KEEP = [...TOOLS.filter(t => t !== 'Coins' && t !== 'Knife'), ...LOG_NAMES, ...FOOD, ...ERRAND_ITEMS];
const shortOfRoom: Cond = v =>
    v.free < Math.max(0, 10 - v.inv('Grain')) + Math.max(0, 5 - v.inv('Raw chicken')) &&
    v.state.inventory.some(i => !LATE_KEEP.includes(i.name) && (i.name !== 'Coins' || boots(v)));
const FIGHT = { skill: 'Strength', allowMaxed: true } as const;

const coins = inv('Coins');
/**
 * Food for the way: a bot that has eaten it all turns round for more, four visits at most. Once Eadgar has his parrot only
 * a start without any does, as after a death, and not from the mountain.
 */
const fed = any(
    v => v.inv(FOOD_ITEM) >= 1,
    did('supplies').ge(4),
    all(
        past(60),
        any(
            did('supplies').some,
            inside,
            all(outside, posZ.ge(3563), v => v.x < 2900),
        ),
    ),
);
/** He has his log: it is on his list in the journal until then. Between his talk and the next read only the talk tells. */
const logGiven = any(past(80), v =>
    past(70)(v) ? v.journalSays(ID, /bring him:.*\bLogs\b/s) === false : v.timesDone('eadgar-3') > 0,
);
/** The log is burnt or about to show as a fire. */
const lit = any(all(plateau, fireNear), just('burn'));
/** After a restart nothing is known to be due before the journal is read. */
const unread: Cond = v => v.questStarted(ID) && v.journalAge(ID) === undefined;
/** One for Eadgar and one for the fire, as far as they are still due. */
const logsDue = (v: PlanView) =>
    any(unread, 'Goutweed')(v) ? 0 : (logGiven(v) ? 0 : 1) + (any(gotDried, lit)(v) ? 0 : 1);
const logsHeld = (v: PlanView) => burnable(v).reduce((n, name) => n + v.inv(name), 0);
/** What pack and bank are short of together; none while the bank is not seen. */
const logsLacking = (v: PlanView) => {
    const stock = burnable(v).map(name => v.bank(name));
    return stock.includes(undefined) ? 0 : logsDue(v) - logsHeld(v) - stock.reduce<number>((n, b) => n + b!, 0);
};
/**
 * What a death takes and the errands left still use: the boots or Tenzing's price, the coins for the shops, food, the Knife for
 * the pineapple and the logs. One visit to the bank is all it gets but for the food and the logs: what
 * is not there, no second one finds. No errand gets a log: without one in the bank the plan ends (`lacks`).
 */
const stocked = all(
    fed,
    v => logsHeld(v) >= logsDue(v),
    any(
        did('supplies').some,
        all(
            any(boots, coins.ge(12)),
            any(
                all(any(gotAlco, all(any(chunks.some, 'Pineapple'), 'Vodka')), any(gotUnf, 'Vial of water')),
                coins.ge(20),
            ),
            any(gotAlco, chunks.some, 'Knife'),
        ),
    ),
);

/** The parrot he gives once more lies in the bank: then he gives none. */
const parrotBanked = all(past(50), not(past(60)), '!Drunk parrot', banked('Drunk parrot'));

const tale = story({ south, prison, kitchen, cave, plateau, yard }, [
    // --- the errands, before the story asks for them: near Taverley, the gnomes and Ardougne ---
    // Little food: the pack will hold grain, chickens, chunks and potion parts.
    beat(
        'supplies',
        any(
            // only Sanfew is left
            'Goutweed',
            all(any(past(60), gotGround), not(parrotBanked), stocked),
            all(any(past(10), did('supplies').some), not(parrotBanked), 'Pestle and mortar', 'Tinderbox', stocked),
        ),
        undefined,
        // What the bank holds of the errands' ends is taken now (`upTo`: none is fine, the errand then runs). 25 slots
        // before food: the grain and chickens are handed in at Eadgar's second visit, ahead of the thistle and robe.
        raw(c =>
            phase(
                bankTask,
                v => {
                    // What the errands done, or their ends in the bank, leave no use for would take the food's slots.
                    const has = (item: string) => v.inv(item) + (v.bank(item) ?? 0) > 0;
                    const potion = gotUnf(v) || has('Unfinished potion') || has('Troll potion');
                    const parrot = gotAlco(v) || has('Drunk parrot');
                    const spent = [
                        ...(parrot && (potion || has('Vial of water')) && boots(v) ? ['Coins'] : []),
                        ...(parrot || chunks.some(v) ? ['Knife'] : []),
                        ...(potion ? ['Vial of water', 'Ranarr weed', 'Herb'] : []),
                        ...(past(70)(v) ? PACK_FILLERS : []),
                    ];
                    const left = (item: string) => !spent.includes(item);
                    return {
                        // everything an errand has made, or a restart would bank the unfinished potion and grind for another
                        depositAllExcept: [...TOOLS, ...ERRAND_ITEMS, ...STORY_ITEMS].filter(left),
                        withdraw: [
                            // those held were banked just before: as many as are due, of the cheapest there
                            ...burnable(v)
                                .filter(name => logsDue(v) > 0 && v.inv(name) + (v.bank(name) ?? 1) > 0)
                                .map(item => ({
                                    item,
                                    count: logsDue(v),
                                    upTo: true,
                                    fillTo: { items: burnable(v), count: logsDue(v) },
                                })),
                            ...[
                                topUp('Coins', 300),
                                // for the pineapple, when no Drunk parrot is banked
                                topUp('Knife', 1),
                                topUp('Law rune', 8),
                                topUp('Air rune', 24),
                                topUp('Water rune', 4),
                                topUp('Drunk parrot', 1),
                                topUp('Ranarr weed', 1),
                                { ...topUp('Herb', 1), ids: [GRIMY_RANARR] },
                                topUp('Vial of water', 1),
                                topUp('Unfinished potion', 1),
                                topUp('Troll potion', 1),
                                topUp('Grain', 10),
                                topUp('Raw chicken', 5),
                                ...(boots(v) ? [] : [topUp(CLIMBING_BOOTS, 1)]),
                            ].filter(w => left(w.item)),
                            // past Eadgar's grain and chickens the pack has the room a way up among trolls asks for
                            { fill: foodOf(10), count: past(70)(v) ? 10 : 3 },
                        ],
                    };
                },
                {
                    name: 'supplies',
                    when: staged(c),
                    obtains: ['Coins', 'Knife'],
                    onFail: retryUnhurt,
                    maxFails: 3,
                    // Each saves a walk when the bank holds it; the plan gets it itself otherwise, but for the Knife, which
                    // the chunks need when there is no parrot.
                    optionalItems: [
                        'Law rune',
                        'Air rune',
                        'Water rune',
                        'Drunk parrot',
                        'Ranarr weed',
                        'Herb',
                        'Vial of water',
                        'Unfinished potion',
                        'Troll potion',
                        'Grain',
                        'Raw chicken',
                        CLIMBING_BOOTS,
                        'Coins',
                        'Knife',
                        ...FOOD,
                    ],
                },
            ),
        ),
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
        any(gotParrot, alco.some, all(did('pete').some, did('pete-b').some)),
        undefined,
        talk('pete', PETE, did('pete').none, { ch: ['When did you add it'], retry: 3 }),
        talk('pete-b', PETE, did('pete').some, { ch: ['What do you feed them'], retry: 3 }),
    ),
    beat('alco', any(gotParrot, alco.some), undefined, mix('alco', PINEAPPLE_CHUNKS, 'Vodka', 'Alco-chunks')),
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
        any(gotUnf, ranarr.some, grimyRanarr),
        undefined,
        // The druids' tower is entered by picking its door (Thieving 46), which fails now and then; it shuts behind the bot.
        go('to-druids', { x: 2566, z: 3356, level: 0 }, not(inBox(2552, 2575, 3350, 3362, 0)), { tol: 1 }),
        op(
            'druids-door',
            'Door',
            'Pick Lock',
            [2566, 3356, 1],
            [inBox(2552, 2575, 3350, 3362, 0), not(inBox(2560, 2564, 3354, 3358, 0))],
            { on: [2565, 3356], expect: 'manage to pick the lock', retry: 12 },
        ),
        fight('druids', 'Chaos druid', [2562, 3357, 13], {
            p: { ...FIGHT, food: FOOD, eatBelow: 0.5, loot: ['Herb'], maxLevelGap: 30 },
            until: any(grimyRanarr, free.none),
            retry: 6,
        }),
    ),
    beat(
        'identify',
        any(gotUnf, ranarr.some, not(grimyRanarr)),
        undefined,
        task('identify', herblore, { mode: 'clean', herbs: ['ranarr'] }, { obtains: ['Ranarr weed'] }),
    ),
    beat('unf', gotUnf, undefined, task('unf', herblore, { mode: 'unfinished', herbs: ['ranarr'] })),
    // Last of the errands: ten grain and, later, five chickens fill most of the pack.
    beat(
        'wheat',
        any(past(70), grain.ge(10)),
        undefined,
        // The wheat field is walled (the east side at x 2656 is closed): walk in through the farm's doors first.
        go('wheat-in', { x: 2649, z: 3347 }, not(within(FARM.x, FARM.z, 6)), { tol: 2, skip: 2 }),
        task('wheat', pick, { loc: 'Wheat', item: 'Grain', count: 10, area: { ...FARM, radius: 10 } }, { retry: 4 }),
    ),

    // --- the story: Sanfew, then Burntmeat and Eadgar send the player to each other ---
    beat('sanfew-start', past(10), 'south', talk('sanfew-start', SANFEW, { ch: ['more work', "I'll do it"] })),
    beat(
        'chickens',
        any(past(70), inv('Raw chicken').ge(5)),
        'yard',
        // In the hut's yard, by the stile the way up climbs. From its north side they are out of reach.
        op('chickens-stile', 'Stile', 'Climb-over', [2817, 3564, 1], inBox(2810, 2825, 3563, 3568, 0), { retry: 3 }),
        // The yard is behind the hut's back door: open it when the fight finds none reachable.
        op('chickens-door', 'Door', 'Open', [2820, 3556, 1], [within(2820, 3556, 5), v => v.lastFailed('chickens')], {
            on: [2820, 3557],
            skip: 4,
        }),
        fight('chickens', 'Chicken', [2818, 3561, 6], {
            p: { ...FIGHT, loot: ['Raw chicken'], respawnWaitTicks: 200 },
            until: any(inv('Raw chicken').ge(5), free.none),
            retry: 4,
        }),
    ),
    beat('burntmeat-1', past(20), 'kitchen', talk('burntmeat-1', BURNTMEAT, { ch: [] })),
    beat('eadgar-1', past(30), 'cave', talk('eadgar-1', EADGAR, NO_THANKS)),
    // A death after it takes the parrot: he gives it again (into a free slot only), and then answers
    // with his plan's menu, whose "More" leads to the one that ends.
    beat(
        'eadgar-2',
        any(past(60), all(past(50), 'Drunk parrot')),
        'cave',
        talk('eadgar-2', EADGAR, not(past(50)), NO_THANKS),
        talk('parrot-back', EADGAR, past(50), { ch: ['^More$', 'No thanks'], obtains: ['Drunk parrot'] }),
    ),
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
        task(
            'thistle',
            interact,
            {
                target: 'npc',
                name: '^Thistle$',
                option: '^Pick$',
                at: { x: 2892, z: 3678, tolerance: 8 },
                expect: 'pick the Troll Thistle',
            },
            undefined,
            { lone: true },
        ),
    ),
    beat(
        'burn',
        any(gotDried, fireNear),
        'plateau',
        // Any log makes the same fire (firemaking.rs2, firemaking_success: `loc_add(.., fire, ..)`, 100 to 199 ticks). The thistle
        // dries on whatever is a `cooking_fire` ([oplocu,_cooking_fire] in cooking.rs2), at the first try and in a few ticks
        // (cooking_generic_troll_thistle: level 1, successchance 1,1).
        task('burn', firemaking, v => ({
            logs: burnable(v).find(name => v.inv(name) > 0) ?? 'Logs',
            area: { x: 2892, z: 3680, radius: 8 },
        })),
    ),
    // A fire that burns out under the use is lit again while a log is left (the burn beat is then not done).
    beat('dry', gotDried, 'plateau', use('dry', 'Troll thistle', 'Fire', undefined, { retry: 3 })),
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
    // He has another Fake man for one a death took.
    beat(
        'eadgar-6',
        any(past(90), all(past(87), 'Fake man')),
        'cave',
        talk('eadgar-6', EADGAR, not(past(87)), NO_THANKS),
        talk('fake-man-back', EADGAR, past(87), { ...NO_THANKS, obtains: ['Fake man'] }),
    ),
    beat('burntmeat-2', past(90), 'kitchen', talk('burntmeat-2', BURNTMEAT, { ch: ['where can I get some goutweed'] })),
    // Behind while the drawers offer Search: they close again by themselves after 300 ticks, and open ones take no Open.
    beat(
        'drawers-open',
        any(past(100), key.some, drawersOpen),
        'kitchen',
        op('drawers-open', 'Kitchen Drawers', 'Open', DRAWERS, { on: [2852, 10049, 1], retry: 3 }),
    ),
    beat(
        'drawers-search',
        any(past(100), key.some),
        'kitchen',
        // the open drawers show a tick or two after the Open: the search is tried again till they do
        op('drawers-search', 'Kitchen Drawers', 'Search', DRAWERS, { on: [2852, 10049, 1], retry: 5 }),
    ),
    // The door shuts again behind the player: once unlocked it is opened again from the east side. A guard past it knocks
    // the player out to (2865,10088).
    beat(
        'storeroom-door',
        any(v => v.questDone(ID), 'Goutweed', all(past(100), inStore)),
        'prison',
        op('storeroom-door', 'Storeroom Door', 'Open', [2870, 10085, 1], { on: [2869, 10085] }),
    ),
    // The goutweed task steps round the patrolling guards, whose clubs cost HP and the way back.
    beat(
        'crate',
        any(v => v.questDone(ID), 'Goutweed'),
        'prison',
        // Just through the door the goutweed task cannot step off (its collision data reads the shut door as open): the
        // bot walks to where a knockout lands, which is where it starts from.
        go('to-landing', { x: 2865, z: 10088, level: 0 }, [within(2869, 10085, 2, 0)], { tol: 1, p: { flee: true } }),
        task('crate', goutweed, { count: 1 }, { retry: 3 }),
    ),
    beat('sanfew-end', v => v.questDone(ID), 'south', talk('sanfew-end', SANFEW, { ch: [] })),
]);

const { isNext, nextAt } = tale;
const toStronghold = nextAt('prison', 'kitchen');
const toCave = nextAt('cave', 'plateau');
const north = any(toStronghold, toCave);
const toYard = nextAt('yard');
/** Past the yard on the mountain or in the Stronghold, chickens still wanted, the way is south as well. */
const southward = any(nextAt('south'), all(toYard, any(inside, posZ.gt(3568))));
// Falador Teleport's runes (Magic 37); a worn Staff of air stands for the air runes.
const hasTele: Cond = v =>
    v.level('Magic') >= 37 &&
    v.inv('Law rune') >= 1 &&
    v.inv('Water rune') >= 1 &&
    (v.inv('Air rune') >= 3 || v.worn('Staff of air') > 0);
// The phases after which the quest's stage may have moved (a beat, the walk that opens the storeroom door, a dialog
// answered): the journal is read again.
const STAGE_BEATS = [
    'sanfew-start',
    'burntmeat-1',
    'eadgar-1',
    'eadgar-2',
    'parrot-back',
    'hide-parrot',
    'eadgar-3',
    'eadgar-4',
    'eadgar-5',
    'rack-parrot',
    'eadgar-6',
    'fake-man-back',
    'burntmeat-2',
    'storeroom-door',
    'to-store',
    'dialog',
];

export default questSteps(ID, {
    name: 'eadgars-ruse',
    description:
        "Eadgar's Ruse: Sanfew, Burntmeat, Eadgar, the parrot (Ardougne zoo) under the prison rack, the scarecrow items, the Troll potion, the Fake man, the storeroom key and goutweed, Sanfew.",
    requires: {
        'Herblore 31': v => v.level('Herblore') >= 31,
        // a Willow fire, the dearest log a route is sure to have; a cheaper one serves too
        'Firemaking 30': v => v.level('Firemaking') >= 30,
    },
    // The tools the tasks refuse to start without; the consumables come from the `supplies` beat, so a resumed run never
    // goes back to a bank for what the quest used up.
    kit: [{ item: 'Pestle and mortar' }, { item: 'Tinderbox' }],
    // No phase fetches these. The rest of what the supplies bank takes only saves a walk: an errand gets it otherwise.
    // two: one Eadgar takes, one is burnt
    bankNeeds: [{ item: new RegExp(`^(${LOG_NAMES.join('|')})$`, 'i'), count: 2, label: 'logs' }],
    needsUnless: v => v.questStarted(ID),
    // those a death took, or a fire that went out too soon, once the bank has none either
    lacks: v =>
        logsLacking(v) > 0 ? [`${logsLacking(v)} more of any logs the bot can burn (${burnable(v).join(', ')})`] : [],
    // the trolls' mountain: not on with a walk that was cut short on low Hitpoints with nothing to eat
    fails: { retryUnhurt: 3 },
    // the trips back for food too: they are bounded (`fed`)
    progress: v => `${stageOf(v)}|${tale.next(v)}|${v.timesDone('supplies')}`,
    steps: [
        task(
            'journal-read',
            journal,
            { quest: ID },
            [
                v => v.questStarted(ID),
                not(underAttack),
                any(
                    v => v.journalAge(ID) === undefined,
                    all(v => (v.journalAge(ID) ?? 0) >= 1, just(...STAGE_BEATS)),
                    v => (v.journalAge(ID) ?? 0) >= 6,
                ),
                v => journalReadBlocker(v.state) === null,
            ],
            { skip: 6 },
        ),
        cont('dialog', dialogOpen, { skip: true }),
        eatUp('eat-up', FOOD, HP_FLOOR, HP_FLOOR, not(underAttack)),
        // Trolls that attack the bot are fought off before anything else (the quest clicks are refused in a fight).
        fightOff(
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
        // The druids' other herbs stay in the pack, unidentified, until it is full: a trip to the bank and the locked door
        // again cost more than their slots. Grain and chickens the supplies took go back, for that room.
        bank(
            'junk-herbs',
            undefined,
            {
                keep: [...TOOLS, ...LOG_NAMES, ...FOOD, ...ERRAND_ITEMS].filter(i => !PACK_FILLERS.includes(i)),
                take: [],
            },
            [isNext('druids'), v => v.free === 0 || PACK_FILLERS.some(i => v.inv(i) > 0)],
        ),
        // New Climbing boots after a death, before the chickens behind the hut and the rocks past them; worn before the
        // junk is banked, which would take them out of the pack.
        ...bootsAtHut(any(north, toYard)),
        // Ten grain and five chickens need fifteen slots less what is held: the herbs, the knife and the coins have done
        // their work by then. Asked before the grain, so the chicken loot never stops on a full pack.
        // Without the Climbing boots, which a death takes, the coins are Tenzing's.
        ...[true, false].map(shod =>
            bank(
                shod ? 'junk-pack' : 'junk-pack-coins',
                undefined,
                {
                    keep: shod ? LATE_KEEP : [...LATE_KEEP, 'Coins'],
                    take: [topUp('Grain', 10), topUp('Raw chicken', 5)],
                },
                all(
                    shod ? boots : not(boots),
                    any(
                        all(isNext('wheat', 'chickens'), shortOfRoom),
                        all(isNext('wheat'), v => v.inv('Grain') + (v.bank('Grain') ?? 0) >= 10),
                    ),
                ),
                { skip: 3, optionalItems: PACK_FILLERS },
            ),
        ),
        toHut(any(north, toYard)),
        ...tale.steps,

        // --- the way down: teleported, or on foot from where the Stronghold lets out ---
        go('tele-south', { x: 2900, z: 3425, level: 0 }, [southward, not(south), hasTele], {
            tol: 6,
            p: { spells: true },
        }),
        go('walk-out', { x: 2827, z: 3645, level: 0 }, [southward, not(hasTele), any(inside, plateau)], {
            tol: 2,
        }),
        // --- the way up and about the Stronghold ---
        op('cave-in', 'Cave Entrance', 'Enter', [2892, 3670, 2], [nextAt('cave'), plateau], { on: [2892, 3672] }),
        go('to-cave', { x: 2893, z: 3671, level: 0 }, [toCave, inside, not(all(cave, nextAt('cave')))], {
            tol: 2,
        }),
        go(
            'to-rack',
            { x: 2828, z: 10095, level: 0 },
            [isNext('hide-parrot', 'rack-parrot'), any(cave, plateau, kitchen)],
            {
                tol: 3,
            },
        ),
        go('to-kitchen', { x: 2844, z: 10056, level: 1 }, [nextAt('kitchen'), any(cave, plateau, prison)], {
            tol: 2,
        }),
        // The walk ends a tile short of the door, on its east side: walked through, it spends the key unread.
        go(
            'to-store',
            { x: 2870, z: 10085, level: 0 },
            [isNext('storeroom-door'), any(cave, plateau, kitchen, prison), not(within(2870, 10085, 1, 0))],
            {
                tol: 1,
            },
        ),
        op('secret-door', 'Secret Door', 'Open', [2827, 3645, 1], [north, mountain, atSecretDoor], {
            on: [2827, 3647],
        }),
        go('to-secret-door', { x: 2827, z: 3645, level: 0 }, [north, mountain, not(atSecretDoor)], {
            tol: 2,
        }),

        // --- between Burthorpe and the mountain ---
        go(
            'to-burthorpe-n',
            { x: 2897, z: 3531, level: 0 },
            [
                any(
                    all(north, v => v.floor <= 1),
                    toYard,
                ),
                posZ.lt(3520),
            ],
            {
                tol: 3,
            },
        ),
        ...pathNorth(north, {
            rocks: all(north, boots),
            stile: all(north, boots),
            toStile: all(any(north, toYard), boots),
        }),
        ...pathSouth(all(southward, not(hasTele))),
        go(
            'to-taverley',
            { x: 2897, z: 3430, level: 0 },
            [southward, floor(0), posX.gt(2822), posZ.lt(3566), posZ.gt(3440), not(hasTele)],
            { tol: 3 },
        ),
    ],
});
