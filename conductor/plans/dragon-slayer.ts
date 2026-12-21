// Dragon Slayer (quest id dragon; server/content/scripts/quests/quest_dragon, areas/*: guild_master, oziach, oracle,
// klarense, ned, duke_horacio, wormbrain), start to done. The stage varp never reaches the client, so the stage rides on
// items (Maze key = Oziach done; coins = Wormbrain / Klarense paid; Plank = ship unpatched; Map part x3 / Crandor map;
// the Dragonfire shield = the map is built), position, and the dialog history for the Oracle's riddle.
// Route (every map piece in one trip, the Duke after the map is whole):
//   Guild master (Champions' Guild) -> Oziach (Edgeville: shield, Maze key, oracle and goblin hints) -> Oracle
//   (Ice Mountain) -> Dwarven mine magic Door (3051,9840) takes silk, unfired bowl, lobster pot and mind bomb ->
//   Chest (3057,9841): Map part -> Wormbrain (jail, 10,000 coins): Map part -> Klarense (2,000 coins: ship) -> the
//   hold's Hole (3047,9639): 3 planks, 12 nails, hammer -> Melzar's Maze -> Duke Horacio (Dragonfire shield) ->
//   Ned (Draynor): hire, then the Crandor map -> Ned on the ship (level 3 hold): sail -> Crandor -> Rock opening
//   (2833,3255) -> Elvarg's lair, gates (2847,9636/7), Elvarg.
// Melzar's Maze (the real route, proven live): the front Door (2941,3248) takes the Maze key; every coloured Key opens
// one Door and is used up: Giant rat -> red, level 1 Ghost -> orange, level 2 Skeleton -> yellow, then the ladders down
// to the south-east room and the funnel Ladder (2932,3240) into the dungeon: Zombie -> blue, Melzar the mad -> magenta,
// Lesser demon -> green, Chest (2935,9657). The ladder (2939,3257) only leads up out of the dungeon.
// The Port Sarim quay Gangplank (3047,3205) is served on level 0 since the client bridge-loc fix 8c1819d62.
// Start: lib:dragon-slayer-start. Elvarg is fought with whatever weapon is worn. Needs: 32 QP (varp 101), melee ~70,
// exactly 12000 coins (the Wormbrain and Klarense gates read the coin count: 2000-9999 after Wormbrain, under 2000
// after the ship), the four oracle items, 3 planks, 12 nails, a hammer, food.
import { phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import { at, combine, F, interactUse, locOp, talkTo, tile, walk, wear, type Opts } from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import {
    idCount,
    inCombat,
    lvl,
    px,
    pz,
    saidPage as dialogSeen,
    started as questStarted,
} from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';

const ID = 'dragon';
const MAP1 = 1535;
const MAP2 = 1536;
const MAP3 = 1537;
const SHIELD = 'Dragonfire shield';

const hired = (v: PlanView) => dialogSeen(v, /get me a ship|take you anywhere/i);
const started = (v: PlanView) => questStarted(v, ID);
const done = (v: PlanView) => v.questDone(ID);
const key = (v: PlanView) => v.inv('Maze key') > 0;
const coins = (v: PlanView) => v.inv('Coins');
const p1 = (v: PlanView) => idCount(v, MAP1);
const p2 = (v: PlanView) => idCount(v, MAP2);
const p3 = (v: PlanView) => idCount(v, MAP3);
const map = (v: PlanView) => v.inv('Crandor map') > 0;
const shieldWorn = (v: PlanView) => v.state.equipment.some(i => i.name === SHIELD);
const shieldHeld = (v: PlanView) => shieldWorn(v) || v.inv(SHIELD) > 0;
const planks = (v: PlanView) => v.inv('Plank');
const four = (v: PlanView) =>
    v.inv('Silk') > 0 && v.inv('Unfired bowl') > 0 && v.inv('Lobster pot') > 0 && v.inv("Wizard's mind bomb") > 0;
// The map is built, the Duke's shield taken, and the map handed to Ned: nothing else leaves the pack empty of pieces.
const given = (v: PlanView) => started(v) && shieldHeld(v) && !map(v) && p1(v) + p2(v) + p3(v) === 0 && planks(v) === 0;

// Places.
const inDungeon = (v: PlanView) => lvl(v) === 0 && pz(v) >= 9636 && pz(v) <= 9664 && px(v) >= 2915 && px(v) <= 2945;
// Inside the building (walls x 2923-2940, z 3240-3257): the corridor z=3258 north of it and the yard are outside.
const inMazeSurface = (v: PlanView) =>
    pz(v) >= 3240 &&
    pz(v) <= 3257 &&
    px(v) >= (lvl(v) === 2 ? 2919 : 2923) &&
    px(v) <= 2940 &&
    lvl(v) <= 2 &&
    !inDungeon(v);
// The dungeon zones (collision flood fills, keys opening one door at a time): the strip below the blue Door, Melzar's
// room beyond it, the north side (corridor z 9653-9655 and the demon's room) beyond the magenta Door, the Chest side.
const dStrip = (v: PlanView) => px(v) >= 2931 && px(v) <= 2933 && pz(v) <= 9644;
const dRoom = (v: PlanView) => px(v) >= 2925 && px(v) <= 2930 && pz(v) >= 9643 && pz(v) <= 9651;
const dNorth = (v: PlanView) =>
    (pz(v) >= 9652 && pz(v) <= 9655 && px(v) >= 2924 && px(v) <= 2939) ||
    (px(v) >= 2934 && px(v) <= 2939 && pz(v) >= 9646 && pz(v) <= 9655);
const dChest = (v: PlanView) => pz(v) >= 9656;
// West of the red doors: only reached through one (x <= 2925 strip, and the pocket by the Ladder (2928,3256)).
const westPocket = (v: PlanView) =>
    lvl(v) === 0 &&
    ((px(v) <= 2925 && pz(v) >= 3253 && pz(v) <= 3257) ||
        (px(v) >= 2926 && px(v) <= 2929 && pz(v) >= 3255 && pz(v) <= 3257));
// The south-east room (x 2932-2940, z 3238-3242), reached only by the level 1 Ladder (2937,3240): the funnel Ladder is there.
const inH = (v: PlanView) => lvl(v) === 0 && pz(v) <= 3242 && px(v) >= 2932 && px(v) <= 2940;
const inOracleRoom = (v: PlanView) => lvl(v) === 0 && px(v) >= 3052 && px(v) <= 3075 && pz(v) >= 9830 && pz(v) <= 9855;
const inShip = (v: PlanView) => pz(v) >= 9630 && pz(v) <= 9650 && px(v) >= 3040 && px(v) <= 3055;
const onDeck = (v: PlanView) =>
    lvl(v) === 1 && px(v) >= 3040 && px(v) <= 3056 && pz(v) >= 3200 && pz(v) <= 3215 && !inShip(v);
const onCrandor = (v: PlanView) => lvl(v) === 0 && px(v) >= 2810 && px(v) <= 2870 && pz(v) >= 3225 && pz(v) <= 3300;
const elvargNear = (v: PlanView) => v.state.nearbyNpcs.some(n => n.name === 'Elvarg' && n.distance <= 5);
const inLair = (v: PlanView) => pz(v) >= 9590 && pz(v) <= 9680 && px(v) >= 2800 && px(v) <= 2880;

// The maze leg: three pieces to get, the ship sound, the map not yet built.
const maze = (v: PlanView) =>
    started(v) && key(v) && p2(v) > 0 && p3(v) > 0 && p1(v) === 0 && !map(v) && planks(v) === 0;

// { maxFails } alone deliberately leaves onFail at its default (unlike F(n)).
const FAIL4 = { maxFails: 4 };
/** Talk to `npc` at (x, z) on `level`, picking `choices`. */
const ask = (
    name: string,
    npc: string,
    x: number,
    z: number,
    choices: string[],
    when: Predicate,
    opts: Opts,
    level = 0,
    tolerance = 3,
) => talkTo(name, { npc, at: at(x, z, tolerance, level) }, when, opts, { choices });
/** `option` on the loc `loc` at tile (x, z, level), from `stand` (x, z, floor: the loc's by default). */
const op = (
    name: string,
    loc: string,
    option: string,
    x: number,
    z: number,
    level: number,
    stand: [number, number, number?],
    when: Predicate,
    opts: Opts = FAIL4,
) => locOp(name, loc, option, at(stand[0], stand[1], 1, stand[2] ?? level), when, opts, { tile: tile(x, z, level) });
/** Use `item` on the Door at tile (x, z, level), from (sx, sz) on that floor. */
const doorUse = (
    name: string,
    item: string,
    x: number,
    z: number,
    level: number,
    sx: number,
    sz: number,
    when: Predicate,
) => interactUse(name, item, '^Door$', at(sx, sz, 1, level), when, FAIL4, { tile: tile(x, z, level) });
/** Kill `target` in the maze for its coloured Key, wanted while the pack holds none. */
const keyFight = (name: string, target: string, x: number, z: number, radius: number, zone: Predicate) =>
    phase(
        combat,
        {
            target,
            skill: 'Strength',
            allowMaxed: true,
            area: { x, z, radius },
            food: ['Swordfish'],
            loot: ['Key'],
            maxLevelGap: 20,
            respawnWaitTicks: 40,
        },
        { name, when: v => zone(v) && v.inv('Key') === 0, until: v => v.inv('Key') > 0, ...F(6) },
    );

export default questPlan(ID, {
    name: 'dragon-slayer',
    description:
        "Dragon Slayer: Guild master, Oziach, Oracle + Dwarven mine door + chest, Wormbrain, Klarense, ship repair, Melzar's Maze chest, Duke's shield, Ned, Crandor, Elvarg.",
    // Start-only: the quest takes the coins and the oracle items; a started quest has paid or used them.
    needs: [
        { item: 'Coins', count: 12000 },
        { item: 'Silk' },
        { item: 'Unfired bowl' },
        { item: 'Lobster pot' },
        { item: "Wizard's mind bomb" },
        { item: 'Plank', count: 3 },
        { item: 'Nails', count: 12 },
        { item: 'Hammer' },
    ],
    needsUnless: v => v.quest(ID) !== 'none',
    phases: [
        // Elvarg is fought under Protect from Melee: an account that trained Slayer or Prayer elsewhere may arrive with its
        // points spent (the combat task refuses prayers with none). The Port Sarim altar (2991,3176) is some 40 tiles west
        // of the quay.
        locOp(
            'altar',
            '^Altar$',
            '^Pray-at$',
            at(2991, 3176, 2, 0),
            v =>
                started(v) &&
                !done(v) &&
                given(v) &&
                !inShip(v) &&
                !onCrandor(v) &&
                !inLair(v) &&
                v.state.prayers.prayerPoints < 20 &&
                v.state.prayers.prayerLevel >= 20,
            FAIL4,
        ),
        // --- Crandor: the lair, then the island ---
        // The lair: the armed Skeletons and Giant skeletons stand between the rope (2833,9657) and the double Gate
        // (2847,9636/7); Elvarg is out of sight until inside it, so walk first (a travel is not stopped by attacks).
        walk('lair-walk', { x: 2852, z: 9637 }, v => inLair(v) && px(v) < 2850 && !done(v), FAIL4, { tolerance: 1 }),
        phase(
            combat,
            {
                target: 'Elvarg',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2852, z: 9637, radius: 30 },
                shield: SHIELD,
                food: ['Swordfish'],
                eatBelow: 0.5,
                prayers: ['Protect from Melee'],
                flick: 'Protect from Melee',
                maxLevelGap: 20,
            },
            { name: 'elvarg', when: v => inLair(v) && !done(v) && elvargNear(v), ...F(8) },
        ),
        // The Skeletons around the Gate attack on the way in: what is on the bot is fought first, unless Elvarg herself is
        // close (the server refuses a second target while one is on the bot).
        phase(
            combat,
            {
                target: 'Skeleton',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2843, z: 9640, radius: 14 },
                food: ['Swordfish'],
                prayers: ['Protect from Melee'],
                flick: 'Protect from Melee',
                maxLevelGap: 40,
            },
            {
                name: 'lair-defend',
                when: v => inLair(v) && !done(v) && inCombat(v) && !elvargNear(v),
                until: v => !inCombat(v),
                ...F(8),
            },
        ),
        op(
            'crandor-descend',
            '^Rock opening$',
            '^Climb-down$',
            2833,
            3255,
            0,
            [2833, 3253],
            v => onCrandor(v) && !done(v),
        ),
        // --- the sail ---
        talkTo('sail', { npc: '^Ned$', at: at(3046, 9640, 2, 3) }, v => given(v) && inShip(v) && lvl(v) === 3, FAIL4, {
            choices: ['Yep lets go'],
            travels: true,
        }),
        op('ship-descend', '^Ladder$', '^Climb-down$', 3049, 3208, 1, [3049, 3207], v => given(v) && onDeck(v)),
        op(
            'board',
            '^Gangplank$',
            '^Cross$',
            3047,
            3205,
            0,
            [3047, 3204, 0],
            v => given(v) && !onDeck(v) && !inShip(v) && !onCrandor(v) && !inLair(v) && !done(v),
        ),
        wear('wear-shield', [SHIELD], v => v.inv(SHIELD) > 0, { maxFails: 3 }),
        // --- Ned: hire, then the map (hired = his "get me a ship" line is in the dialog history) ---
        ask(
            'ned-give',
            '^Ned$',
            3100,
            3258,
            ['going to take me to Crandor'],
            v => map(v) && shieldHeld(v) && !given(v) && hired(v),
            F(4),
        ),
        ask('ned-hire', '^Ned$', 3100, 3258, ['sailor'], v => map(v) && shieldHeld(v) && !given(v) && !hired(v), F(4)),
        ask(
            'ned-give-again',
            '^Ned$',
            3100,
            3258,
            ['going to take me to Crandor'],
            v => map(v) && shieldHeld(v) && !given(v),
            F(4),
        ),
        ask(
            'duke',
            '^Duke Horacio$',
            3210,
            3220,
            ['shield that will protect'],
            v => started(v) && map(v) && !shieldHeld(v) && !inDungeon(v) && !inMazeSurface(v),
            FAIL4,
            1,
        ),
        // --- leave the maze with the map: ladder up, then the front Door with the Maze key ---
        combine(
            'combine-a',
            {
                use: { name: '^Map part$', id: MAP1 },
                on: { name: '^Map part$', id: MAP2 },
                product: '^Crandor map$',
            },
            v => started(v) && p1(v) > 0 && p2(v) > 0 && p3(v) > 0,
            F(3),
        ),
        op(
            'maze-exit-ladder',
            '^Ladder$',
            '^Climb-up$',
            2939,
            9657,
            0,
            [2938, 9657],
            v => started(v) && inDungeon(v) && map(v),
        ),
        doorUse('maze-leave', '^Maze key$', 2941, 3248, 0, 2940, 3248, v => started(v) && inMazeSurface(v) && map(v)),
        // --- Melzar's Maze (map of the walk, collision flood fill with the coloured Doors as walls): the front Door ->
        // giant Rat (red Key) -> red Door (2926,3253) -> west pocket -> Ladder (2928,3256) up -> level 1: the quest Ghost
        // (orange Key) -> orange Door (2931,3253) -> Ladder (2934,3254) up -> level 2: the quest Skeleton (yellow Key) ->
        // yellow Door (2924,3249) -> Ladder (2940,3240) down -> level 1 Ladder (2937,3240) down -> the south-east room ->
        // the funnel Ladder (2932,3240) down -> dungeon: the Zombies (blue Key) -> blue Door (2931,9643) -> Melzar the
        // mad (magenta Key) -> magenta Door (2929,9652) -> the Lesser demon (green Key) -> green Door (2936,9655) -> Chest
        // (2935,9657), approached from the south (the loc's forceapproach turns with its angle). Each Key opens one Door
        // and is used up, so the pack holds at most one coloured Key. ---
        op(
            'maze-chest-search',
            '^Chest$',
            '^Search$',
            2935,
            9657,
            0,
            [2935, 9656],
            v => maze(v) && inDungeon(v) && dChest(v),
            F(4),
        ),
        op(
            'maze-chest-open',
            '^Chest$',
            '^Open$',
            2935,
            9657,
            0,
            [2935, 9656],
            v => maze(v) && inDungeon(v) && dChest(v),
            F(4),
        ),
        doorUse(
            'maze-green-door',
            '^Key$',
            2936,
            9655,
            0,
            2936,
            9655,
            v => maze(v) && inDungeon(v) && dNorth(v) && v.inv('Key') > 0,
        ),
        keyFight('maze-demon', 'Lesser demon', 2936, 9650, 7, v => maze(v) && inDungeon(v) && dNorth(v)),
        doorUse(
            'maze-magenta-door',
            '^Key$',
            2929,
            9652,
            0,
            2929,
            9651,
            v => maze(v) && inDungeon(v) && dRoom(v) && v.inv('Key') > 0,
        ),
        keyFight('maze-melzar', 'Melzar the mad', 2929, 9649, 6, v => maze(v) && inDungeon(v) && dRoom(v)),
        doorUse(
            'maze-blue-door',
            '^Key$',
            2931,
            9643,
            0,
            2932,
            9643,
            v => maze(v) && inDungeon(v) && dStrip(v) && v.inv('Key') > 0,
        ),
        keyFight('maze-zombie', 'Zombie', 2932, 9642, 4, v => maze(v) && inDungeon(v) && dStrip(v)),
        op(
            'maze-funnel',
            '^Ladder$',
            '^Climb-down$',
            2932,
            3240,
            0,
            [2933, 3240],
            v => maze(v) && inMazeSurface(v) && inH(v),
        ),
        op(
            'maze-l1-down',
            '^Ladder$',
            '^Climb-down$',
            2937,
            3240,
            1,
            [2938, 3240],
            v => maze(v) && inMazeSurface(v) && lvl(v) === 1 && pz(v) <= 3243,
        ),
        op(
            'maze-l2-down',
            '^Ladder$',
            '^Climb-down$',
            2940,
            3240,
            2,
            [2940, 3241],
            v => maze(v) && inMazeSurface(v) && lvl(v) === 2 && pz(v) <= 3249 && v.inv('Key') === 0,
        ),
        doorUse(
            'maze-yellow-door',
            '^Key$',
            2924,
            3249,
            2,
            2924,
            3250,
            v => maze(v) && inMazeSurface(v) && lvl(v) === 2 && pz(v) >= 3250 && v.inv('Key') > 0,
        ),
        keyFight(
            'maze-skeleton',
            'Skeleton',
            2925,
            3253,
            8,
            v => maze(v) && inMazeSurface(v) && lvl(v) === 2 && pz(v) >= 3250,
        ),
        op(
            'maze-l1-up',
            '^Ladder$',
            '^Climb-up$',
            2934,
            3254,
            1,
            [2934, 3253],
            v => maze(v) && inMazeSurface(v) && lvl(v) === 1 && px(v) >= 2931 && pz(v) >= 3246 && v.inv('Key') === 0,
        ),
        doorUse(
            'maze-orange-door',
            '^Key$',
            2931,
            3253,
            1,
            2930,
            3253,
            v => maze(v) && inMazeSurface(v) && lvl(v) === 1 && px(v) <= 2930 && pz(v) >= 3244 && v.inv('Key') > 0,
        ),
        keyFight(
            'maze-ghost',
            'Ghost',
            2928,
            3251,
            7,
            v => maze(v) && inMazeSurface(v) && lvl(v) === 1 && px(v) <= 2930 && pz(v) >= 3244,
        ),
        op(
            'maze-pocket-ladder',
            '^Ladder$',
            '^Climb-up$',
            2928,
            3256,
            0,
            [2927, 3256],
            v => maze(v) && inMazeSurface(v) && westPocket(v),
        ),
        doorUse(
            'maze-red-door',
            '^Key$',
            2926,
            3253,
            0,
            2927,
            3253,
            v => maze(v) && inMazeSurface(v) && lvl(v) === 0 && !westPocket(v) && !inH(v) && v.inv('Key') > 0,
        ),
        keyFight(
            'maze-rat',
            'Giant rat',
            2930,
            3252,
            8,
            v => maze(v) && inMazeSurface(v) && lvl(v) === 0 && !westPocket(v) && !inH(v),
        ),
        doorUse(
            'maze-enter',
            '^Maze key$',
            2941,
            3248,
            0,
            2942,
            3248,
            v => maze(v) && !inMazeSurface(v) && !inDungeon(v) && !inShip(v) && !onDeck(v),
        ),
        // --- ship: patch the hole, then step out ---
        op(
            'hold-exit',
            '^Ladder$',
            '^Climb-up$',
            3048,
            9640,
            2,
            [3047, 9640],
            v => started(v) && inShip(v) && lvl(v) === 2 && planks(v) === 0 && !given(v),
        ),
        op(
            'disembark',
            '^Gangplank$',
            '^Cross$',
            3047,
            3206,
            1,
            [3047, 3207],
            v => started(v) && onDeck(v) && planks(v) === 0 && !given(v),
        ),
        interactUse(
            'patch',
            '^Plank$',
            '^Hole$',
            at(3047, 9640, 1, 1),
            v => started(v) && planks(v) > 0 && inShip(v) && lvl(v) === 1,
            FAIL4,
            { tile: tile(3047, 9639, 1) },
        ),
        op(
            'hold-enter',
            '^Ladder$',
            '^Climb-down$',
            3049,
            3208,
            1,
            [3049, 3207],
            v => started(v) && planks(v) > 0 && coins(v) < 2000 && onDeck(v),
        ),
        op(
            'board-repair',
            '^Gangplank$',
            '^Cross$',
            3047,
            3205,
            0,
            [3047, 3204, 0],
            v => started(v) && planks(v) > 0 && coins(v) < 2000 && !onDeck(v) && !inShip(v),
        ),
        // --- the Oracle's chest (Map part 3): the room behind the magic Door has no walk out, the Door opens from inside ---
        op(
            'oracle-room-exit',
            '^Door$',
            '^Open$',
            3051,
            9840,
            0,
            [3052, 9840],
            v => started(v) && p3(v) > 0 && inOracleRoom(v),
        ),
        // --- Port Sarim: Klarense (the ship), Wormbrain (Map part 2) ---
        ask(
            'klarense',
            '^Klarense$',
            3047,
            3204,
            ['could buy it', 'sounds good'],
            v => started(v) && p2(v) > 0 && coins(v) >= 2000 && coins(v) < 10000 && planks(v) > 0,
            FAIL4,
            0,
            2,
        ),
        // Wormbrain sits behind the cell bars: `talk` finds him unreachable, the server takes the op from within 3 tiles in sight.
        phase(
            interact,
            {
                target: 'npc',
                name: '^Wormbrain$',
                option: '^Talk-to$',
                at: at(3011, 3188, 1, 0),
                unreachable: true,
                choices: ['piece of map', 'could pay', '10,000 it is'],
            },
            {
                name: 'wormbrain',
                when: v => started(v) && key(v) && p3(v) > 0 && p2(v) === 0 && coins(v) >= 10000 && !map(v),
                maxFails: 4,
            },
        ),

        op(
            'oracle-chest-search',
            '^Chest$',
            '^Search$',
            3057,
            9841,
            0,
            [3057, 9842],
            v => started(v) && key(v) && v.inv('Silk') === 0 && p3(v) === 0 && p1(v) === 0 && !map(v) && !shieldHeld(v),
            F(4),
        ),
        op(
            'oracle-chest-open',
            '^Chest$',
            '^Open$',
            3057,
            9841,
            0,
            [3057, 9842],
            v => started(v) && key(v) && v.inv('Silk') === 0 && p3(v) === 0 && p1(v) === 0 && !map(v) && !shieldHeld(v),
            F(4),
        ),
        op(
            'oracle-door',
            '^Door$',
            '^Open$',
            3051,
            9840,
            0,
            [3050, 9840],
            v => started(v) && key(v) && four(v) && dialogSeen(v, /behind a door below|worm string/i),
        ),
        ask(
            'oracle',
            '^Oracle$',
            3015,
            3503,
            ['piece of the map'],
            v => started(v) && key(v) && four(v) && !dialogSeen(v, /behind a door below|worm string/i),
            FAIL4,
            0,
            2,
        ),
        // --- Oziach: the shield hint, the Maze key and the map hints ---
        ask(
            'oziach-a',
            '^Oziach$',
            3069,
            3516,
            [
                'sell me some Rune plate',
                'guildmaster of the Champions',
                'how am I meant to prove',
                'dragon, that sounds',
                'antidragon shield',
                'where can I find this dragon',
                'first piece',
                'second piece',
                'third piece',
                'get everything together',
            ],
            v => started(v) && !key(v),
            F(3),
            0,
            2,
        ),
        ask(
            'oziach-b',
            '^Oziach$',
            3069,
            3516,
            [
                'antidragon shield',
                'where can I find this dragon',
                'first piece',
                'second piece',
                'third piece',
                'get everything together',
            ],
            v => started(v) && !key(v),
            F(3),
            0,
            2,
        ),
        // Walking in through the north Door (3191,3363) makes the Guild master greet the bot (a continue page), which can
        // cost the first talk; the second talk starts inside the guild.
        ask('guild-master-retry', '^Guild master$', 3191, 3360, ['Rune Plate mail'], v => v.quest(ID) === 'none', F(4)),
        ask('guild-master', '^Guild master$', 3191, 3360, ['Rune Plate mail'], v => v.quest(ID) === 'none', F(4)),
    ],
    // The quest tab and the map pieces, keys and shield gathered; planks, coins and the maze walk do not count.
    progress: v =>
        progressFlags(v, ID, [
            ['hired', hired],
            ['key', key],
            ['p1', s => p1(s) > 0],
            ['p2', s => p2(s) > 0],
            ['p3', s => p3(s) > 0],
            ['four', four],
            ['map', map],
            ['shield', shieldHeld],
            ['given', given],
        ]),
});
