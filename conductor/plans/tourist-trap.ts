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
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    at,
    buy,
    combine,
    dialog,
    F,
    interactUse,
    ladderDown,
    ladderUp,
    locOp,
    one,
    openLoc,
    search,
    talkTo,
    tile,
    unequipAll,
    walk,
    wear,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import {
    box,
    dialogOpen,
    heardPage as heard,
    inCombat,
    lastIs,
    lvl,
    px,
    pz,
    started as questStarted,
    wears as worn,
} from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';

const ID = 'desertrescue';
// The two XP picks (116,250 XP each): any of Fletching, Agility, Smithing, Thieving.
const PICKS = ['Agility', 'Thieving'];

const n = (v: PlanView, name: string) => v.inv(name);
const started = (v: PlanView) => questStarted(v, ID);
const under = (v: PlanView) => pz(v) > 9000;
const surface = (v: PlanView) => pz(v) < 6000;
const inCamp = (v: PlanView) => surface(v) && box(v, 3274, 3312, 3010, 3046);
const inTent = (v: PlanView) => surface(v) && box(v, 3166, 3174, 3046, 3050);
const slaveWorn = (v: PlanView) => worn(v, /^Slaves' shirt$/i) && worn(v, /^Slave robe$/i) && worn(v, /^Slave boots$/i);
const slaveHeld = (v: PlanView) => n(v, "Slaves' shirt") > 0 && n(v, 'Slave robe') > 0 && n(v, 'Slave boots') > 0;

const slaveTried = (v: PlanView) => lastIs(v, 'slave', 'slave-retry');
const key = (v: PlanView) => n(v, 'Metal key');
const bkey = (v: PlanView) => n(v, 'Bedobin key');
const plans = (v: PlanView) => n(v, 'Technical plans');
const tip = (v: PlanView) => n(v, 'Prototype dart tip');
const dart = (v: PlanView) => n(v, 'Prototype dart');
const bd = (v: PlanView) => n(v, 'Bronze dart') > 0; // the 6 darts Al Shabim gives: stage 16 or later
const pine = (v: PlanView) => n(v, 'Tenti pineapple');
const barrel = (v: PlanView) => n(v, 'Barrel');
const ana = (v: PlanView) => n(v, 'Ana in a barrel');

const challenged = (v: PlanView) => heard(v, /challenging me/i);
// The guard's hint is gone from the 20-page history after the long talks that follow: later items stand for it.
const hintDone = (v: PlanView) =>
    heard(v, /I'm sure you get my meaning/i) || bkey(v) > 0 || plans(v) > 0 || tip(v) > 0 || dart(v) > 0 || bd(v);
const sailing = (v: PlanView) => heard(v, /books on the subject of sailing/i);
const distracted = (v: PlanView) => heard(v, /quite a catch in my day/i);
const curious = (v: PlanView) => heard(v, /all the items needed/i);
const sentOut = (v: PlanView) => heard(v, /cart moves out of sight/i);
const liftDone = (v: PlanView) => heard(v, /no one operating the lift/i);
const pulled = (v: PlanView) => heard(v, /OUT OF HERE/);
const pickedUp = (v: PlanView) => heard(v, /feel sick/i);
const ready = (v: PlanView) => heard(v, /get in the back of the cart|jump in the cart/i);

// Where the plan is working: inside the camp, or outside it.
const wantInside = (v: PlanView) =>
    !hintDone(v) || (bkey(v) > 0 && plans(v) === 0 && tip(v) === 0 && dart(v) === 0) || bd(v);
const loading = (v: PlanView) => under(v) && pz(v) <= 9425 && px(v) >= 3284;
const anaZone = (v: PlanView) => under(v) && pz(v) >= 9427;

const slaveChoices = [
    "I've just arrived",
    'that sounds interesting',
    "What's that then",
    'I can try to undo them',
    'funny you should say',
    "let's give it a go",
    "Yes, I'll trade|different instead",
];

const SHABIM = { npc: '^Al Shabim$', at: at(3171, 3027, 2) };
const SLAVE = { npc: '^Male slave$', at: at(3301, 3017) };
const MINE_DOOR_BELOW = tile(3278, 9426);
const CART_ABOVE = tile(3287, 3023);
const CART_ANA = tile(3318, 9430);

// The quest tab and the dialog and message events and the key items of the quest in order; the picks and food are
// not progress.
const FLAGS: [string, (v: PlanView) => boolean][] = [
    ['challenged', challenged],
    ['hint', hintDone],
    ['slave', v => slaveHeld(v) || slaveWorn(v)],
    ['key', v => key(v) > 0],
    ['bedobin', v => bkey(v) > 0],
    ['plans', v => plans(v) > 0],
    ['tip', v => tip(v) > 0],
    ['dart', v => dart(v) > 0],
    ['bronze-darts', bd],
    ['sailing', sailing],
    ['distracted', distracted],
    ['curious', curious],
    ['cart', sentOut],
    ['lift', liftDone],
    ['pulled', pulled],
    ['pickedup', pickedUp],
    ['ready', ready],
    ['ana', v => ana(v) > 0],
];

export default questPlan(ID, {
    name: 'tourist-trap',
    description:
        'Tourist Trap: Shantay shop, pass, Irena, the Mercenary Captain, slave clothes, Al Shabim, Captain Siad plans, dart, Ana in a barrel by cart, winch and cart out, Irena.',
    // The flags, then the place.
    progress: v =>
        `${progressFlags(v, ID, FLAGS)}|${anaZone(v) ? 'ana-zone' : loading(v) ? 'loading' : under(v) ? 'under' : inCamp(v) ? 'camp' : ''}`,
    phases: [
        phase(
            combat,
            {
                target: 'Mercenary Captain',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 3270, z: 3029, radius: 8 },
                food: ['Swordfish'],
                eatBelow: 0.5,
            },
            {
                name: 'fight',
                when: v => started(v) && key(v) === 0 && (challenged(v) || inCombat(v)),
                until: v => key(v) > 0,
                maxFails: 4,
            },
        ),
        phase(
            items,
            { unequip: ['weapon'] },
            {
                name: 'unwield',
                when: v => key(v) > 0 && surface(v) && worn(v, /scimitar/i) && !(inCamp(v) && inCombat(v)),
                maxFails: 2,
            },
        ),
        dialog('dialog', dialogOpen, { onFail: 'continue' }),
        phase(
            combat,
            {
                target: 'Rowdy Guard',
                skill: 'Strength',
                allowMaxed: true,
                targetRange: 'visible',
                area: { x: 3290, z: 3025, radius: 20 },
                weapon: 'Mithril scimitar',
                food: ['Swordfish'],
                eatBelow: 0.5,
                maxLevelGap: 20,
            },
            { name: 'defend', when: v => inCombat(v) && inCamp(v), until: v => !inCombat(v), maxFails: 4 },
        ),
        phase(
            combat,
            {
                target: 'Rowdy Guard',
                skill: 'Strength',
                allowMaxed: true,
                targetRange: 'visible',
                area: { x: 3295, z: 9440, radius: 40 },
                food: ['Swordfish'],
                eatBelow: 0.5,
                maxLevelGap: 20,
            },
            {
                name: 'defend-mine',
                when: v => inCombat(v) && under(v) && !/settle|mine$/.test(v.last?.phase ?? ''),
                until: v => !inCombat(v),
                maxFails: 4,
            },
        ),
        // --- the finish: Ana in a barrel to the Shantay pass from the south ---
        locOp(
            'rescue',
            '^Shantay pass$',
            '^Go-through$',
            at(3302, 3113, 2),
            v => ana(v) > 0 && surface(v) && !inCamp(v),
            { maxFails: 3 },
            { choices: PICKS },
        ),
        // --- on the surface with Ana ---
        locOp(
            'ride-out',
            '^Mine Cart$',
            '^Search$',
            at(3286, 3023, 2),
            v => inCamp(v) && ana(v) === 0 && (ready(v) || lastIs(v, 'driver')),
            { maxFails: 3 },
            { tile: CART_ABOVE, choices: ["Yes, I'll get on"] },
        ),
        talkTo(
            'driver',
            { npc: '^Mine cart driver$', at: at(3287, 3021, 2) },
            v => inCamp(v) && ana(v) === 0 && pickedUp(v) && !ready(v) && n(v, 'Coins') >= 100 && !lastIs(v, 'driver'),
            F(3),
            {
                choices: [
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
        interactUse(
            'cart-place',
            '^Ana in a barrel$',
            '^Mine Cart$',
            at(3286, 3023, 2),
            v => inCamp(v) && ana(v) > 0,
            { maxFails: 3 },
            { tile: CART_ABOVE },
        ),
        search(
            'take-upper',
            '^Barrel$',
            tile(3278, 3017),
            at(3278, 3019, 2),
            undefined,
            v => inCamp(v) && ana(v) === 0 && liftDone(v) && pulled(v) && !pickedUp(v),
            { maxFails: 3 },
        ),
        locOp(
            'winch',
            '^Winch$',
            '^Use$',
            at(3279, 3019, 2),
            v => inCamp(v) && ana(v) === 0 && liftDone(v) && !pulled(v) && !pickedUp(v),
            { maxFails: 3 },
            { expect: 'OUT OF HERE', tile: tile(3279, 3017) },
        ),
        // --- underground with Ana ---
        openLoc(
            'exit-mine',
            '^Mine door entrance$',
            at(3278, 9424, 2),
            v => under(v) && ana(v) === 0 && liftDone(v) && px(v) <= 3283,
            F(4),
            MINE_DOOR_BELOW,
        ),
        locOp(
            'cave-out',
            '^Mine cave$',
            '^Walk.through$',
            at(3285, 9415),
            v => under(v) && ana(v) === 0 && liftDone(v) && px(v) >= 3284,
            { maxFails: 3 },
        ),
        interactUse(
            'winch-help',
            '^Ana in a barrel$',
            '^Winch bucket$',
            at(3292, 9421, 2),
            v => loading(v) && ana(v) > 0,
            { maxFails: 3 },
            { choices: ['Yes please', 'gregarious'] },
        ),
        search(
            'find-ana',
            '^Barrel$',
            tile(3303, 9418),
            at(3302, 9418, 2),
            undefined,
            v => loading(v) && barrel(v) === 0 && ana(v) === 0 && sentOut(v) && !liftDone(v),
            { maxFails: 3 },
        ),
        locOp(
            'ride-2',
            '^Mine Cart$',
            '^Search$',
            at(3318, 9429),
            v => anaZone(v) && barrel(v) === 0 && ana(v) === 0 && sentOut(v),
            F(10),
            { tile: CART_ANA, choices: ['Yes, of course'] },
        ),
        interactUse(
            'ana-cart',
            '^Ana in a barrel$',
            '^Mine Cart$',
            at(3318, 9429),
            v => anaZone(v) && ana(v) > 0,
            { maxFails: 3 },
            { tile: CART_ANA },
        ),
        phase(
            interact,
            { target: 'npc', name: '^Ana$', use: { item: '^Barrel$' }, at: at(3302, 9464, 3) },
            { name: 'ana-barrel', when: v => anaZone(v) && barrel(v) > 0, maxFails: 3 },
        ),
        locOp('ride-1', '^Mine Cart$', '^Search$', at(3302, 9418), v => loading(v) && barrel(v) > 0, F(10), {
            tile: tile(3303, 9417),
            choices: ['Yes, of course'],
        }),
        locOp(
            'take-barrel',
            '^Barrel$',
            '^Search$',
            at(3302, 9418, 2),
            v => loading(v) && barrel(v) === 0 && ana(v) === 0 && !sentOut(v) && !liftDone(v) && bd(v) && pine(v) === 0,
            { maxFails: 3 },
            { tile: tile(3303, 9418), choices: ['Yeah, cool'] },
        ),
        locOp(
            'cave-in',
            '^Mine cave$',
            '^Walk.through$',
            at(3279, 9415),
            v => under(v) && px(v) <= 3280 && bd(v) && pine(v) === 0 && !liftDone(v) && ana(v) === 0,
            { maxFails: 3 },
        ),
        phase(
            interact,
            { target: 'npc', name: '^Mercenary$', use: { item: '^Tenti pineapple$' }, at: at(3278, 9417, 2) },
            { name: 'give-pineapple', when: v => under(v) && pine(v) > 0 && slaveWorn(v), maxFails: 3 },
        ),
        // --- the tent: darts ---
        talkTo('show-dart', SHABIM, v => surface(v) && !inTent(v) && dart(v) > 0, { maxFails: 3 }),
        locOp('tent-out', '^Tent door$', '^Walk-through$', at(3169, 3047), v => inTent(v) && dart(v) > 0, {
            maxFails: 3,
        }),
        combine(
            'feathers',
            { use: '^Feather$', on: '^Prototype dart tip$', product: 'Prototype dart' },
            v => tip(v) > 0 && n(v, 'Feather') >= 10,
            F(12),
        ),
        interactUse(
            'anvil',
            '^Bronze bar$',
            'experimental anvil',
            at(3171, 3047),
            v => inTent(v) && plans(v) > 0 && n(v, 'Bronze bar') > 0 && tip(v) === 0 && dart(v) === 0,
            F(5),
            { choices: ["Yes, I'd like to try"] },
        ),
        // The anvil's result lands a few seconds after the task ends: walk between two tiles until it shows.
        ...[
            { x: 3168, z: 3048 },
            { x: 3172, z: 3047 },
        ].map((t, i) =>
            walk(
                `settle-${i}`,
                t,
                v =>
                    inTent(v) &&
                    plans(v) > 0 &&
                    tip(v) === 0 &&
                    dart(v) === 0 &&
                    n(v, 'Bronze bar') === 0 &&
                    v.state.tick % 2 === i,
                { maxFails: 3 },
                { tolerance: 1 },
            ),
        ),
        talkTo(
            'tent-guard',
            { npc: '^Bedabin Nomad Guard$', at: at(3170, 3043, 2) },
            v => surface(v) && !inTent(v) && plans(v) > 0 && curious(v) && tip(v) === 0 && dart(v) === 0,
            { maxFails: 3 },
        ),
        talkTo(
            'shabim-plans',
            SHABIM,
            v =>
                surface(v) &&
                !inCamp(v) &&
                plans(v) > 0 &&
                !curious(v) &&
                n(v, 'Bronze bar') > 0 &&
                n(v, 'Feather') >= 10,
            { maxFails: 3 },
            { choices: ['very interested', 'kind of curious'] },
        ),
        // --- Captain Siad's office (level 1) ---
        ladderDown(
            'office-down',
            at(3289, 3036, 1, 1),
            v => lvl(v) === 1 && plans(v) > 0,
            { maxFails: 3 },
            {
                tile: tile(3290, 3036),
            },
        ),
        openLoc(
            'chest',
            '^Chest$',
            at(3291, 3034, 1, 1),
            v => lvl(v) === 1 && bkey(v) > 0 && plans(v) === 0 && distracted(v),
            { maxFails: 4 },
            tile(3292, 3033),
        ),
        talkTo(
            'siad',
            { npc: '^Captain Siad$', at: at(3290, 3034, 2, 1) },
            v => lvl(v) === 1 && bkey(v) > 0 && plans(v) === 0 && sailing(v) && !distracted(v),
            { maxFails: 3 },
            { choices: ['I wanted to have a chat', 'lot of books', 'interested in sailing', 'cut of your jib'] },
        ),
        search(
            'bookcase',
            '^Bookcase$',
            tile(3284, 3032),
            at(3285, 3033, 1, 1),
            'sailing',
            v => lvl(v) === 1 && bkey(v) > 0 && plans(v) === 0 && !sailing(v),
            { maxFails: 3 },
        ),
        ladderUp(
            'office-up',
            at(3290, 3035),
            v => inCamp(v) && lvl(v) === 0 && bkey(v) > 0 && plans(v) === 0 && tip(v) === 0 && dart(v) === 0,
            { maxFails: 3 },
            { tile: tile(3290, 3036) },
        ),
        // --- Al Shabim for the key ---
        talkTo(
            'shabim-key',
            SHABIM,
            v =>
                surface(v) &&
                !inCamp(v) &&
                hintDone(v) &&
                !bd(v) &&
                bkey(v) === 0 &&
                plans(v) === 0 &&
                tip(v) === 0 &&
                dart(v) === 0,
            { maxFails: 3 },
            { choices: ['looking for a pineapple', "Yes, I'm interested"] },
        ),
        // --- the camp gate, both ways ---
        unequipAll('strip', v => inCamp(v) && slaveWorn(v) && !wantInside(v) && under(v) === false, { maxFails: 2 }),
        walk(
            'step-in',
            { x: 3277, z: 3029 },
            v => surface(v) && px(v) === 3273 && wantInside(v) && ana(v) === 0,
            { maxFails: 3 },
            { tolerance: 1 },
        ),
        walk(
            'step-out',
            { x: 3268, z: 3029 },
            v => surface(v) && px(v) === 3273 && !wantInside(v),
            { maxFails: 3 },
            { tolerance: 1 },
        ),
        openLoc(
            'gate-out',
            '^Gate$',
            at(3275, 3029),
            v => inCamp(v) && !wantInside(v) && !slaveWorn(v),
            { maxFails: 3 },
            tile(3273, 3029),
        ),
        openLoc(
            'gate-in',
            '^Gate$',
            at(3271, 3029),
            v =>
                started(v) &&
                key(v) > 0 &&
                surface(v) &&
                !inCamp(v) &&
                !inTent(v) &&
                px(v) <= 3272 &&
                px(v) > 3240 &&
                wantInside(v) &&
                ana(v) === 0 &&
                !worn(v, /scimitar/i),
            { maxFails: 3 },
            tile(3273, 3029),
        ),
        walk(
            'to-camp',
            { x: 3268, z: 3029 },
            v =>
                started(v) &&
                key(v) > 0 &&
                surface(v) &&
                !inCamp(v) &&
                !inTent(v) &&
                wantInside(v) &&
                ana(v) === 0 &&
                (px(v) <= 3240 || px(v) > 3312 || pz(v) < 3015 || pz(v) > 3046),
            { maxFails: 3 },
            { tolerance: 4 },
        ),
        // The Rowdy Guards (3280,3026) (3287,3030) (3296,3026) attack anyone who passes within a tile: go round them.
        walk(
            'camp-route',
            { x: 3284, z: 3014 },
            v =>
                inCamp(v) &&
                lvl(v) === 0 &&
                px(v) < 3282 &&
                pz(v) > 3014 &&
                ana(v) === 0 &&
                ((!hintDone(v) && !slaveHeld(v)) || bd(v)),
            { maxFails: 3 },
            { tolerance: 2, waypoints: [{ x: 3275, z: 3021 }] },
        ),
        // --- inside the camp, going into the mine ---
        talkTo(
            'cave-guard',
            { npc: '^Mercenary$', at: at(3278, 9418, 2) },
            v => under(v) && slaveWorn(v) && !hintDone(v),
            { maxFails: 3 },
            { choices: ['different area', 'quite right', 'understand each other'] },
        ),
        openLoc(
            'leave-mine',
            '^Mine door entrance$',
            at(3278, 9424, 2),
            v => under(v) && hintDone(v) && !bd(v),
            F(4),
            MINE_DOOR_BELOW,
        ),
        openLoc(
            'mine-door',
            '^Mine door entrance$',
            at(3301, 3034, 2),
            v => inCamp(v) && lvl(v) === 0 && slaveWorn(v) && wantInside(v) && ana(v) === 0 && !liftDone(v),
            { maxFails: 3 },
            tile(3301, 3036),
        ),
        wear(
            'dress',
            ["Slaves' shirt", 'Slave robe', 'Slave boots'],
            v => inCamp(v) && slaveHeld(v) && !slaveWorn(v) && wantInside(v) && (!hintDone(v) || bd(v)),
            { maxFails: 2 },
        ),
        talkTo(
            'slave-retry',
            SLAVE,
            v =>
                inCamp(v) &&
                !slaveHeld(v) &&
                n(v, 'Desert robe') > 0 &&
                (heard(v, /suppose you want something/i) || slaveTried(v)),
            { maxFails: 4 },
            { choices: slaveChoices.slice(5) },
        ),
        talkTo(
            'slave',
            SLAVE,
            v => inCamp(v) && !slaveHeld(v) && !slaveWorn(v) && n(v, 'Desert robe') > 0 && !slaveTried(v),
            F(3),
            { choices: slaveChoices },
        ),
        // --- the Captain ---
        talkTo(
            'captain',
            { npc: '^Mercenary Captain$', at: at(3267, 3029, 3) },
            v => started(v) && key(v) === 0 && surface(v) && !challenged(v) && !inCamp(v),
            { maxFails: 3 },
            { choices: ['Wow! A real captain', 'tough guy', "Can't I do something", 'Sorry Sir', 'funny captain'] },
        ),
        // --- the start ---
        talkTo(
            'irena',
            { npc: '^Irena$', at: at(3303, 3112, 2) },
            v => v.quest(ID) === 'none' && pz(v) < 3116,
            { maxFails: 3 },
            { choices: ["What's the matter", 'Is there a reward', 'calm down'] },
        ),
        locOp(
            'cross',
            '^Shantay pass$',
            '^Go-through$',
            at(3302, 3119, 2),
            v => v.quest(ID) === 'none' && pz(v) >= 3116 && n(v, 'Desert robe') > 0,
            { maxFails: 3 },
            { choices: ["poster doesn't scare"] },
        ),
        buy(
            'shop',
            'Shantay',
            { x: 3304, z: 3121 },
            [...one('Shantay pass', 'Desert shirt', 'Desert robe', 'Desert boots'), { item: 'Waterskin(4)', count: 2 }],
            v => v.quest(ID) === 'none' && pz(v) >= 3116 && n(v, 'Desert robe') === 0,
            { maxFails: 2 },
        ),
    ],
});
