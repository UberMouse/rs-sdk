// The Tourist Trap (server scripts: quests/quest_desertrescue/scripts/, varp desertrescue 0-29, 30 = done), start to done.
// The quest tab shows only none/started/done, so the stages ride on held items, worn items, position and the dialog
// and message history. Stages (varp): 0 Irena (south of the Shantay pass) -> 1; the Mercenary Captain (3270,3029,
// outside the camp gate): the "funny captain who can't fight his own battles" chain makes him fight alone, the kill
// gives a Metal key (-> 4); the Gate (3273,3029) with the key (-> 5; no weapon or armour worn in the camp); a male
// slave: lock-picking (Thieving roll, 3 fails in a row near a guard = a cell) and the trade of three desert clothes
// for slave clothes (-> 8); the Mine door (3301,3036) in slave clothes (-> 9, below at 3278,9426); the cave guard
// (3279,9415) wants a pineapple (-> 10); Al Shabim (Bedabin camp 3171,3025) gives a Bedobin key (-> 11); Captain Siad's
// office (ladder 3290,3036, level 1): bookcase search + sailing talk distract him, the chest opens with the key: Technical
// plans (-> 12); Al Shabim (needs a bronze bar and 10 feathers held) (-> 13); the tent guard (3170,3045) lets the plans in;
// the experimental anvil (3171,3048) makes a Prototype dart tip (Smithing 20), feathers on it a Prototype dart (Fletching
// 10, a fail wastes the 10 feathers); Al Shabim takes it (-> 16) and gives a Tenti pineapple + 6 bronze darts; the cave
// guard takes the pineapple (-> 17); the cave (3281,9415) -> the cart (3303,9417) to Ana's room (agility roll) -> an empty
// Barrel from the loading room used on Ana (-> 19) -> the barrel on the room's cart (3318,9430) (-> 20) -> that cart back
// (3302,9417) -> search a barrel there (-> 21) -> the winch bucket (3292,9423) with the guard (-> 22) -> out by the
// cave + the Mine door -> the winch (3279,3017) (-> 23) -> the barrel (3278,3017) (-> 24) -> the Mine Cart (3287,3023)
// (-> 25) -> the driver (100 gp bribe) -> the cart again (-> 26, lands at 3258,3029 with Ana in a barrel) -> the Shantay
// pass from the south (-> 27, Ana, Irena, two XP picks: -> 30).
// Heat: every ~150 ticks in the desert a waterskin charge is drunk (none left: 1-10 damage); the camp is exempt.
// Start save: lib:tourist-trap-start (Thieving 80, Fletching 10, 1000 coins, a Hammer, 3 Bronze bars and 100 Feathers; the plan buys the pass, desert clothes and waterskins at the Shantay shop).
// Restart-safe: gates read held items, worn items, position and the dialog and message history, never run counts.
import { dialog } from '@conductor/plans/lib/phases';
import { progressFlags } from '@conductor/plans/lib/quest-plan';
import {
    all,
    any,
    buy,
    type Cond,
    dialogOpen,
    down,
    fight,
    floor,
    give,
    go,
    inBox,
    inCombat,
    inv,
    just,
    mix,
    not,
    one,
    op,
    open,
    questSteps,
    raw,
    said,
    search,
    started,
    talk,
    task,
    up,
    use,
    wear,
    who,
    worn,
} from '@conductor/plans/lib/quest-steps';
import { px, pz } from '@conductor/plans/lib/view';
import items from '@conductor/tasks/items';

const ID = 'desertrescue';
// The two XP picks (116,250 XP each): any of Fletching, Agility, Smithing, Thieving.
const PICKS = ['Agility', 'Thieving'];

const begun = started(ID);
const fresh: Cond = v => v.quest(ID) === 'none';
const X =
    (ok: (x: number) => boolean): Cond =>
    v =>
        ok(px(v));
const Z =
    (ok: (z: number) => boolean): Cond =>
    v =>
        ok(pz(v));
const under = Z(z => z > 9000);
const surface = Z(z => z < 6000);
const inCamp = all(surface, inBox(3274, 3312, 3010, 3046));
const inTent = all(surface, inBox(3166, 3174, 3046, 3050));
const slaveWorn = all(worn(/^Slaves' shirt$/i), worn(/^Slave robe$/i), worn(/^Slave boots$/i));
const slaveHeld = all("Slaves' shirt", 'Slave robe', 'Slave boots');
const slaveTried = just('slave', 'slave-retry');
const scimitar = worn(/scimitar/i);

const key = inv('Metal key');
const bkey = inv('Bedobin key');
const plans = inv('Technical plans');
const tip = inv('Prototype dart tip');
const dart = inv('Prototype dart');
const darts = inv('Bronze dart').some; // the 6 darts Al Shabim gives: stage 16 or later
const pine = inv('Tenti pineapple');
const barrel = inv('Barrel');
const ana = inv('Ana in a barrel');

const challenged = said(/challenging me/i);
// The guard's hint is gone from the 20-page history after the long talks that follow: later items stand for it.
const hintDone = any(said(/I'm sure you get my meaning/i), bkey.some, plans.some, tip.some, dart.some, darts);
const sailing = said(/books on the subject of sailing/i);
const distracted = said(/quite a catch in my day/i);
const curious = said(/all the items needed/i);
const sentOut = said(/cart moves out of sight/i);
const liftDone = said(/no one operating the lift/i);
const pulled = said(/OUT OF HERE/);
const pickedUp = said(/feel sick/i);
const ready = said(/get in the back of the cart|jump in the cart/i);

// Where the plan is working: inside the camp, or outside it.
const wantInside = any(not(hintDone), all(bkey.some, plans.none, tip.none, dart.none), darts);
const loading = all(
    under,
    Z(z => z <= 9425),
    X(x => x >= 3284),
);
const anaZone = all(
    under,
    Z(z => z >= 9427),
);
// No dart-making item yet: the stage before the tent.
const noDart = [tip.none, dart.none];

const slaveChoices = [
    "I've just arrived",
    'that sounds interesting',
    "What's that then",
    'I can try to undo them',
    'funny you should say',
    "let's give it a go",
    "Yes, I'll trade|different instead",
];
// Fight params shared by the Captain and the Rowdy Guards.
const FIGHT = { skill: 'Strength' as const, allowMaxed: true, food: ['Swordfish'], eatBelow: 0.5 };

const SHABIM = who('Al Shabim', [3171, 3027, 2]);
const SLAVE = who('Male slave', [3301, 3017]);
const MINE_DOOR_BELOW = [3278, 9426] as const;
const CART_ABOVE = [3287, 3023] as const;
const CART_ANA = [3318, 9430] as const;
const WALK = '^Walk.through$';

// The quest tab and the dialog and message events and the key items of the quest in order; the picks and food are
// not progress.
const FLAGS: [string, Cond][] = [
    ['challenged', challenged],
    ['hint', hintDone],
    ['slave', any(slaveHeld, slaveWorn)],
    ['key', key.some],
    ['bedobin', bkey.some],
    ['plans', plans.some],
    ['tip', tip.some],
    ['dart', dart.some],
    ['bronze-darts', darts],
    ['sailing', sailing],
    ['distracted', distracted],
    ['curious', curious],
    ['cart', sentOut],
    ['lift', liftDone],
    ['pulled', pulled],
    ['pickedup', pickedUp],
    ['ready', ready],
    ['ana', ana.some],
];

export default questSteps(ID, {
    name: 'tourist-trap',
    description:
        'Tourist Trap: Shantay shop, pass, Irena, the Mercenary Captain, slave clothes, Al Shabim, Captain Siad plans, dart, Ana in a barrel by cart, winch and cart out, Irena.',
    fails: { retry: 3 },
    // The Shantay shop sells the pass, desert clothes and 2 waterskins for 165 gp, carried; a quest already under way has bought them.
    needs: [{ item: 'Coins', count: 165 }],
    needsUnless: v => !fresh(v),
    // The flags, then the place.
    progress: v =>
        `${progressFlags(v, ID, FLAGS)}|${anaZone(v) ? 'ana-zone' : loading(v) ? 'loading' : under(v) ? 'under' : inCamp(v) ? 'camp' : ''}`,
    steps: [
        fight('fight', 'Mercenary Captain', [3270, 3029, 8], [begun, key.none, any(challenged, inCombat)], {
            until: key.some,
            retryUnhurt: 4,
            p: FIGHT,
        }),
        task('unwield', items, { unequip: ['weapon'] }, [key.some, surface, scimitar, not(all(inCamp, inCombat))], {
            retry: 2,
        }),
        // Must follow `unwield`.
        raw(dialog('dialog', dialogOpen, { onFail: 'continue' })),
        fight('defend', 'Rowdy Guard', [3290, 3025, 20], [inCombat, inCamp], {
            until: not(inCombat),
            retryUnhurt: 4,
            p: { ...FIGHT, targetRange: 'visible', weapon: 'Mithril scimitar', maxLevelGap: 20 },
        }),
        fight(
            'defend-mine',
            'Rowdy Guard',
            [3295, 9440, 40],
            [inCombat, under, v => !/settle|mine$/.test(v.last?.phase ?? '')],
            { until: not(inCombat), retryUnhurt: 4, p: { ...FIGHT, targetRange: 'visible', maxLevelGap: 20 } },
        ),
        // --- the finish: Ana in a barrel to the Shantay pass from the south ---
        op('rescue', 'Shantay pass', 'Go-through', [3302, 3113, 2], [ana.some, surface, not(inCamp)], { ch: PICKS }),
        // --- on the surface with Ana ---
        op('ride-out', 'Mine Cart', 'Search', [3286, 3023, 2], [inCamp, ana.none, any(ready, just('driver'))], {
            on: CART_ABOVE,
            ch: ["Yes, I'll get on"],
        }),
        talk(
            'driver',
            who('Mine cart driver', [3287, 3021, 2]),
            [inCamp, ana.none, pickedUp, not(ready), inv('Coins').ge(100), not(just('driver'))],
            {
                skip: 3,
                ch: [
                    'Nice cart',
                    'wagon wheel',
                    'good turn deserves',
                    'shot perhaps',
                    'penny in for a pound',
                    "it's like this",
                    'ten gold',
                    'hundred it is',
                ],
            },
        ),
        use('cart-place', 'Ana in a barrel', 'Mine Cart', [3286, 3023, 2], [inCamp, ana.some], { on: CART_ABOVE }),
        search('take-upper', 'Barrel', [3278, 3019, 2], [inCamp, ana.none, liftDone, pulled, not(pickedUp)], {
            on: [3278, 3017],
        }),
        op('winch', 'Winch', 'Use', [3279, 3019, 2], [inCamp, ana.none, liftDone, not(pulled), not(pickedUp)], {
            expect: 'OUT OF HERE',
            on: [3279, 3017],
        }),
        // --- underground with Ana ---
        open('exit-mine', 'Mine door entrance', [3278, 9424, 2], [under, ana.none, liftDone, X(x => x <= 3283)], {
            on: MINE_DOOR_BELOW,
            skip: 4,
        }),
        op('cave-out', 'Mine cave', WALK, [3285, 9415], [under, ana.none, liftDone, X(x => x >= 3284)]),
        use('winch-help', 'Ana in a barrel', 'Winch bucket', [3292, 9421, 2], [loading, ana.some], {
            ch: ['Yes please', 'gregarious'],
        }),
        search('find-ana', 'Barrel', [3302, 9418, 2], [loading, barrel.none, ana.none, sentOut, not(liftDone)], {
            on: [3303, 9418],
        }),
        op('ride-2', 'Mine Cart', 'Search', [3318, 9429], [anaZone, barrel.none, ana.none, sentOut], {
            on: CART_ANA,
            ch: ['Yes, of course'],
            skip: 10,
        }),
        use('ana-cart', 'Ana in a barrel', 'Mine Cart', [3318, 9429], [anaZone, ana.some], { on: CART_ANA }),
        give('ana-barrel', 'Ana', 'Barrel', [3302, 9464, 3], [anaZone, barrel.some]),
        op('ride-1', 'Mine Cart', 'Search', [3302, 9418], [loading, barrel.some], {
            on: [3303, 9417],
            ch: ['Yes, of course'],
            skip: 10,
        }),
        op(
            'take-barrel',
            'Barrel',
            'Search',
            [3302, 9418, 2],
            [loading, barrel.none, ana.none, not(sentOut), not(liftDone), darts, pine.none],
            { on: [3303, 9418], ch: ['Yeah, cool'] },
        ),
        op(
            'cave-in',
            'Mine cave',
            WALK,
            [3279, 9415],
            [under, X(x => x <= 3280), darts, pine.none, not(liftDone), ana.none],
        ),
        give('give-pineapple', 'Mercenary', 'Tenti pineapple', [3278, 9417, 2], [under, pine.some, slaveWorn]),
        // --- the tent: darts ---
        talk('show-dart', SHABIM, [surface, not(inTent), dart.some]),
        op('tent-out', 'Tent door', 'Walk-through', [3169, 3047], [inTent, dart.some]),
        mix('feathers', 'Feather', 'Prototype dart tip', /Prototype dart/, [tip.some, inv('Feather').ge(10)], {
            skip: 12,
        }),
        use('anvil', 'Bronze bar', /experimental anvil/, [3171, 3047], [inTent, plans.some, 'Bronze bar', ...noDart], {
            skip: 5,
            ch: ["Yes, I'd like to try"],
        }),
        // The anvil's result lands a few seconds after the task ends: walk between two tiles until it shows.
        ...(
            [
                [3168, 3048],
                [3172, 3047],
            ] as const
        ).map(([x, z], i) =>
            go(`settle-${i}`, [x, z], [inTent, plans.some, ...noDart, '!Bronze bar', v => v.state.tick % 2 === i], {
                tol: 1,
            }),
        ),
        talk('tent-guard', who('Bedabin Nomad Guard', [3170, 3043, 2]), [
            surface,
            not(inTent),
            plans.some,
            curious,
            ...noDart,
        ]),
        talk(
            'shabim-plans',
            SHABIM,
            [surface, not(inCamp), plans.some, not(curious), 'Bronze bar', inv('Feather').ge(10)],
            {
                ch: ['very interested', 'kind of curious'],
            },
        ),
        // --- Captain Siad's office (level 1) ---
        down('office-down', [3289, 3036, 1, 1], [floor(1), plans.some], { on: [3290, 3036] }),
        open('chest', 'Chest', [3291, 3034, 1, 1], [floor(1), bkey.some, plans.none, distracted], {
            on: [3292, 3033],
            retry: 4,
        }),
        talk(
            'siad',
            who('Captain Siad', [3290, 3034, 2, 1]),
            [floor(1), bkey.some, plans.none, sailing, not(distracted)],
            { ch: ['I wanted to have a chat', 'lot of books', 'interested in sailing', 'cut of your jib'] },
        ),
        search('bookcase', 'Bookcase', [3285, 3033, 1, 1], [floor(1), bkey.some, plans.none, not(sailing)], {
            on: [3284, 3032],
            expect: 'sailing',
        }),
        up('office-up', [3290, 3035], [inCamp, floor(0), bkey.some, plans.none, ...noDart], { on: [3290, 3036] }),
        // --- Al Shabim for the key ---
        talk('shabim-key', SHABIM, [surface, not(inCamp), hintDone, not(darts), bkey.none, plans.none, ...noDart], {
            ch: ['looking for a pineapple', "Yes, I'm interested"],
        }),
        // --- the camp gate, both ways ---
        task('strip', items, { unequip: ['all'] }, [inCamp, slaveWorn, not(wantInside), not(under)], { retry: 2 }),
        go('step-in', [3277, 3029], [surface, X(x => x === 3273), wantInside, ana.none], { tol: 1 }),
        go('step-out', [3268, 3029], [surface, X(x => x === 3273), not(wantInside)], { tol: 1 }),
        open('gate-out', 'Gate', [3275, 3029], [inCamp, not(wantInside), not(slaveWorn)], { on: [3273, 3029] }),
        open(
            'gate-in',
            'Gate',
            [3271, 3029],
            [
                begun,
                key.some,
                surface,
                not(inCamp),
                not(inTent),
                X(x => x <= 3272 && x > 3240),
                wantInside,
                ana.none,
                not(scimitar),
            ],
            { on: [3273, 3029] },
        ),
        go(
            'to-camp',
            [3268, 3029],
            [
                begun,
                key.some,
                surface,
                not(inCamp),
                not(inTent),
                wantInside,
                ana.none,
                v => px(v) <= 3240 || px(v) > 3312 || pz(v) < 3015 || pz(v) > 3046,
            ],
            { tol: 4 },
        ),
        // The Rowdy Guards (3280,3026) (3287,3030) (3296,3026) attack anyone who passes within a tile: go round them.
        go(
            'camp-route',
            [3284, 3014],
            [
                inCamp,
                floor(0),
                X(x => x < 3282),
                Z(z => z > 3014),
                ana.none,
                any(all(not(hintDone), not(slaveHeld)), darts),
            ],
            { tol: 2, p: { waypoints: [{ x: 3275, z: 3021 }] } },
        ),
        // --- inside the camp, going into the mine ---
        talk('cave-guard', who('Mercenary', [3278, 9418, 2]), [under, slaveWorn, not(hintDone)], {
            ch: ['different area', 'quite right', 'understand each other'],
        }),
        open('leave-mine', 'Mine door entrance', [3278, 9424, 2], [under, hintDone, not(darts)], {
            on: MINE_DOOR_BELOW,
            skip: 4,
        }),
        open(
            'mine-door',
            'Mine door entrance',
            [3301, 3034, 2],
            [inCamp, floor(0), slaveWorn, wantInside, ana.none, not(liftDone)],
            { on: [3301, 3036] },
        ),
        wear(
            'dress',
            ["Slaves' shirt", 'Slave robe', 'Slave boots'],
            [inCamp, slaveHeld, not(slaveWorn), wantInside, any(not(hintDone), darts)],
            { retry: 2 },
        ),
        talk(
            'slave-retry',
            SLAVE,
            [inCamp, not(slaveHeld), 'Desert robe', any(said(/suppose you want something/i), slaveTried)],
            { ch: slaveChoices.slice(5), retry: 4 },
        ),
        talk('slave', SLAVE, [inCamp, not(slaveHeld), not(slaveWorn), 'Desert robe', not(slaveTried)], {
            ch: slaveChoices,
            skip: 3,
        }),
        // --- the Captain ---
        talk(
            'captain',
            who('Mercenary Captain', [3267, 3029, 3]),
            [begun, key.none, surface, not(challenged), not(inCamp)],
            { ch: ['Wow! A real captain', 'tough guy', "Can't I do something", 'Sorry Sir', 'funny captain'] },
        ),
        // --- the start ---
        talk('irena', who('Irena', [3303, 3112, 2]), [fresh, Z(z => z < 3116)], {
            ch: ["What's the matter", 'Is there a reward', 'calm down'],
        }),
        op('cross', 'Shantay pass', 'Go-through', [3302, 3119, 2], [fresh, Z(z => z >= 3116), 'Desert robe'], {
            ch: ["poster doesn't scare"],
        }),
        buy(
            'shop',
            'Shantay',
            { x: 3304, z: 3121 },
            [...one('Shantay pass', 'Desert shirt', 'Desert robe', 'Desert boots'), { item: 'Waterskin(4)', count: 2 }],
            [fresh, Z(z => z >= 3116), '!Desert robe'],
            { retry: 2 },
        ),
    ],
});
