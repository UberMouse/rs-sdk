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
import {
    all,
    any,
    begun,
    down,
    fight,
    finished,
    floor,
    go,
    held,
    inBox,
    inCombat,
    inv,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    raw,
    saidPage,
    stage,
    staged,
    started,
    talk,
    tally,
    task,
    total,
    up,
    use,
    wear,
    who,
    worn,
    type Cond,
    type If,
} from '@conductor/plans/lib/quest-steps';
import { combine, F } from '@conductor/plans/lib/phases';
import { idCount, lvl } from '@conductor/plans/lib/view';
import type combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';
import type { z } from 'zod/v4';

const ID = 'dragon';
const SHIELD = 'Dragonfire shield';

const on = started(ID);
const done = finished(ID);
const hired = saidPage(/get me a ship|take you anywhere/i);
const oracleHint = /behind a door below|worm string/i;
const piece = (id: number) => tally(v => idCount(v, id));
const [p1, p2, p3] = [piece(1535), piece(1536), piece(1537)];
const coins = inv('Coins');
const planks = inv('Plank');
const level = tally(lvl);
const shieldHeld = any(worn(/^Dragonfire shield$/), SHIELD);
const four = all('Silk', 'Unfired bowl', 'Lobster pot', "Wizard's mind bomb");
// The map is built, the Duke's shield taken, and the map handed to Ned: nothing else leaves the pack empty of pieces.
const given = all(on, shieldHeld, '!Crandor map', total(p1, p2, p3).none, planks.none);
// The maze leg: three pieces to get, the ship sound, the map not yet built.
const maze = all('Maze key', p2.some, p3.some, p1.none, '!Crandor map', planks.none);
const elvargNear: Cond = v => v.state.nearbyNpcs.some(n => n.name === 'Elvarg' && n.distance <= 5);
const prayerLow: Cond = v => v.state.prayers.prayerPoints < 20 && v.state.prayers.prayerLevel >= 20;

// Places.
const inDungeon = inBox(2915, 2945, 9636, 9664, 0);
// Inside the building (walls x 2923-2940, z 3240-3257): the corridor z=3258 north of it and the yard are outside.
const inMazeSurface = all(
    not(inDungeon),
    any(inBox(2919, 2940, 3240, 3257, 2), all(level.lt(2), inBox(2923, 2940, 3240, 3257))),
);
// The dungeon zones (collision flood fills, keys opening one door at a time): the strip below the blue Door, Melzar's
// room beyond it, the north side (corridor z 9653-9655 and the demon's room) beyond the magenta Door, the Chest side.
const dStrip = all(posX.ge(2931), posX.le(2933), posZ.le(9644));
const dRoom = inBox(2925, 2930, 9643, 9651);
const dNorth = any(inBox(2924, 2939, 9652, 9655), inBox(2934, 2939, 9646, 9655));
// West of the red doors: only reached through one (x <= 2925 strip, and the pocket by the Ladder (2928,3256)).
const westPocket = all(floor(0), any(all(posX.le(2925), posZ.ge(3253), posZ.le(3257)), inBox(2926, 2929, 3255, 3257)));
// The south-east room (x 2932-2940, z 3238-3242), reached only by the level 1 Ladder (2937,3240): the funnel Ladder is there.
const inH = all(floor(0), posZ.le(3242), posX.ge(2932), posX.le(2940));
const inOracleRoom = inBox(3052, 3075, 9830, 9855, 0);
const inShip = inBox(3040, 3055, 9630, 9650);
const onDeck = all(inBox(3040, 3056, 3200, 3215, 1), not(inShip));
const onCrandor = inBox(2810, 2870, 3225, 3300, 0);
const inLair = inBox(2800, 2880, 9590, 9680);

const MELEE = { skill: 'Strength', allowMaxed: true, food: ['Swordfish'] } satisfies Partial<
    z.input<typeof combat.params>
>;
const PROTECT = { prayers: ['Protect from Melee'], flick: 'Protect from Melee' } satisfies Partial<
    z.input<typeof combat.params>
>;
const NED = who('Ned', [3100, 3258, 3, 0]);
const GUILD_MASTER = who('Guild master', [3191, 3360, 3, 0]);
const OZIACH = who('Oziach', [3069, 3516, 2, 0]);
const OZIACH_HINTS = [
    'antidragon shield',
    'where can I find this dragon',
    'first piece',
    'second piece',
    'third piece',
    'get everything together',
];

/** Use `item` on the Door at tile (x, z, level), from (sx, sz) on that floor. */
const door = (name: string, item: string, [x, z, l]: [number, number, number], [sx, sz]: [number, number], w?: If) =>
    use(name, item, 'Door', [sx, sz, 1, l], w, { on: [x, z, l] });
/** Kill `target` in the maze for its coloured Key, wanted while the pack holds none. */
const keyFight = (name: string, target: string, x: number, z: number, radius: number) =>
    fight(name, target, [x, z, radius], '!Key', {
        skip: 6,
        until: held('Key'),
        p: { ...MELEE, loot: ['Key'], maxLevelGap: 20, respawnWaitTicks: 40 },
    });

export default questSteps(ID, {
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
    needsUnless: begun(ID),
    fails: { max: 4 },
    steps: [
        // Elvarg is fought under Protect from Melee: an account that trained Slayer or Prayer elsewhere may arrive with its
        // points spent (the combat task refuses prayers with none). The Port Sarim altar (2991,3176) is some 40 tiles west
        // of the quay.
        op(
            'altar',
            'Altar',
            'Pray-at',
            [2991, 3176, 2, 0],
            [not(done), given, not(inShip), not(onCrandor), not(inLair), prayerLow],
        ),
        // --- Crandor: the lair, then the island ---
        // The lair: the armed Skeletons and Giant skeletons stand between the rope (2833,9657) and the double Gate
        // (2847,9636/7); Elvarg is out of sight until inside it, so walk first (a travel is not stopped by attacks).
        stage(
            [inLair, not(done)],
            go('lair-walk', [2852, 9637], posX.lt(2850), { tol: 1 }),
            fight('elvarg', 'Elvarg', [2852, 9637, 30], elvargNear, {
                skip: 8,
                p: { ...MELEE, shield: SHIELD, eatBelow: 0.5, ...PROTECT, maxLevelGap: 20 },
            }),
            // The Skeletons around the Gate attack on the way in: what is on the bot is fought first, unless Elvarg herself is
            // close (the server refuses a second target while one is on the bot).
            fight('lair-defend', 'Skeleton', [2843, 9640, 14], [inCombat, not(elvargNear)], {
                skip: 8,
                until: not(inCombat),
                p: { ...MELEE, ...PROTECT, maxLevelGap: 40 },
            }),
        ),
        op('crandor-descend', 'Rock opening', 'Climb-down', [2833, 3253, 1, 0], [onCrandor, not(done)], {
            on: [2833, 3255, 0],
        }),
        // --- the sail ---
        stage(
            given,
            talk('sail', who('Ned', [3046, 9640, 2, 3]), [inShip, floor(3)], {
                ch: ['Yep lets go'],
                p: { travels: true },
            }),
            down('ship-descend', [3049, 3207, 1, 1], onDeck, { on: [3049, 3208, 1] }),
            op(
                'board',
                'Gangplank',
                'Cross',
                [3047, 3204, 1, 0],
                [not(onDeck), not(inShip), not(onCrandor), not(inLair), not(done)],
                {
                    on: [3047, 3205, 0],
                },
            ),
        ),
        wear('wear-shield', [SHIELD], SHIELD, { max: 3 }),
        // --- Ned: hire, then the map (hired = his "get me a ship" line is in the dialog history) ---
        stage(
            ['Crandor map', shieldHeld, not(given)],
            talk('ned-give', NED, hired, { skip: 4, ch: ['going to take me to Crandor'] }),
            talk('ned-hire', NED, not(hired), { skip: 4, ch: ['sailor'] }),
            talk('ned-give-again', NED, { skip: 4, ch: ['going to take me to Crandor'] }),
        ),
        stage(
            on,
            talk(
                'duke',
                who('Duke Horacio', [3210, 3220, 3, 1]),
                ['Crandor map', not(shieldHeld), not(inDungeon), not(inMazeSurface)],
                {
                    ch: ['shield that will protect'],
                },
            ),
            // --- leave the maze with the map: ladder up, then the front Door with the Maze key ---
            raw(c =>
                combine(
                    'combine-a',
                    {
                        use: { name: '^Map part$', id: 1535 },
                        on: { name: '^Map part$', id: 1536 },
                        product: '^Crandor map$',
                    },
                    staged(c, p1.some, p2.some, p3.some),
                    F(3),
                ),
            ),
            up('maze-exit-ladder', [2938, 9657, 1, 0], [inDungeon, 'Crandor map'], { on: [2939, 9657, 0] }),
            door('maze-leave', 'Maze key', [2941, 3248, 0], [2940, 3248], all(inMazeSurface, 'Crandor map')),
            // --- Melzar's Maze (map of the walk, collision flood fill with the coloured Doors as walls): the front Door ->
            // giant Rat (red Key) -> red Door (2926,3253) -> west pocket -> Ladder (2928,3256) up -> level 1: the quest Ghost
            // (orange Key) -> orange Door (2931,3253) -> Ladder (2934,3254) up -> level 2: the quest Skeleton (yellow Key) ->
            // yellow Door (2924,3249) -> Ladder (2940,3240) down -> level 1 Ladder (2937,3240) down -> the south-east room ->
            // the funnel Ladder (2932,3240) down -> dungeon: the Zombies (blue Key) -> blue Door (2931,9643) -> Melzar the
            // mad (magenta Key) -> magenta Door (2929,9652) -> the Lesser demon (green Key) -> green Door (2936,9655) -> Chest
            // (2935,9657), approached from the south (the loc's forceapproach turns with its angle). Each Key opens one Door
            // and is used up, so the pack holds at most one coloured Key. ---
            stage(
                maze,
                stage(
                    inDungeon,
                    stage(
                        posZ.ge(9656),
                        op('maze-chest-search', 'Chest', 'Search', [2935, 9656, 1, 0], {
                            on: [2935, 9657, 0],
                            skip: 4,
                        }),
                        open('maze-chest-open', 'Chest', [2935, 9656, 1, 0], { on: [2935, 9657, 0], skip: 4 }),
                    ),
                    stage(
                        dNorth,
                        door('maze-green-door', 'Key', [2936, 9655, 0], [2936, 9655], 'Key'),
                        keyFight('maze-demon', 'Lesser demon', 2936, 9650, 7),
                    ),
                    stage(
                        dRoom,
                        door('maze-magenta-door', 'Key', [2929, 9652, 0], [2929, 9651], 'Key'),
                        keyFight('maze-melzar', 'Melzar the mad', 2929, 9649, 6),
                    ),
                    stage(
                        dStrip,
                        door('maze-blue-door', 'Key', [2931, 9643, 0], [2932, 9643], 'Key'),
                        keyFight('maze-zombie', 'Zombie', 2932, 9642, 4),
                    ),
                ),
                stage(
                    inMazeSurface,
                    down('maze-funnel', [2933, 3240, 1, 0], inH, { on: [2932, 3240, 0] }),
                    down('maze-l1-down', [2938, 3240, 1, 1], [floor(1), posZ.le(3243)], { on: [2937, 3240, 1] }),
                    down('maze-l2-down', [2940, 3241, 1, 2], [floor(2), posZ.le(3249), '!Key'], {
                        on: [2940, 3240, 2],
                    }),
                    stage(
                        [floor(2), posZ.ge(3250)],
                        door('maze-yellow-door', 'Key', [2924, 3249, 2], [2924, 3250], 'Key'),
                        keyFight('maze-skeleton', 'Skeleton', 2925, 3253, 8),
                    ),
                    up('maze-l1-up', [2934, 3253, 1, 1], [floor(1), posX.ge(2931), posZ.ge(3246), '!Key'], {
                        on: [2934, 3254, 1],
                    }),
                    stage(
                        [floor(1), posX.le(2930), posZ.ge(3244)],
                        door('maze-orange-door', 'Key', [2931, 3253, 1], [2930, 3253], 'Key'),
                        keyFight('maze-ghost', 'Ghost', 2928, 3251, 7),
                    ),
                    up('maze-pocket-ladder', [2927, 3256, 1, 0], westPocket, { on: [2928, 3256, 0] }),
                    stage(
                        [floor(0), not(westPocket), not(inH)],
                        door('maze-red-door', 'Key', [2926, 3253, 0], [2927, 3253], 'Key'),
                        keyFight('maze-rat', 'Giant rat', 2930, 3252, 8),
                    ),
                ),
                door(
                    'maze-enter',
                    'Maze key',
                    [2941, 3248, 0],
                    [2942, 3248],
                    [not(inMazeSurface), not(inDungeon), not(inShip), not(onDeck)],
                ),
            ),
            // --- ship: patch the hole, then step out ---
            up('hold-exit', [3047, 9640, 1, 2], [inShip, floor(2), planks.none, not(given)], { on: [3048, 9640, 2] }),
            op('disembark', 'Gangplank', 'Cross', [3047, 3207, 1, 1], [onDeck, planks.none, not(given)], {
                on: [3047, 3206, 1],
            }),
            stage(
                planks.some,
                use('patch', 'Plank', 'Hole', [3047, 9640, 1, 1], [inShip, floor(1)], { on: [3047, 9639, 1] }),
                stage(
                    coins.lt(2000),
                    down('hold-enter', [3049, 3207, 1, 1], onDeck, { on: [3049, 3208, 1] }),
                    op('board-repair', 'Gangplank', 'Cross', [3047, 3204, 1, 0], [not(onDeck), not(inShip)], {
                        on: [3047, 3205, 0],
                    }),
                ),
            ),
            // --- the Oracle's chest (Map part 3): the room behind the magic Door has no walk out, the Door opens from inside ---
            open('oracle-room-exit', 'Door', [3052, 9840, 1, 0], [p3.some, inOracleRoom], { on: [3051, 9840, 0] }),
            // --- Port Sarim: Klarense (the ship), Wormbrain (Map part 2) ---
            talk(
                'klarense',
                who('Klarense', [3047, 3204, 2, 0]),
                [p2.some, coins.ge(2000), coins.lt(10000), planks.some],
                {
                    ch: ['could buy it', 'sounds good'],
                },
            ),
            // Wormbrain sits behind the cell bars: `talk` finds him unreachable, the server takes the op from within 3 tiles in sight.
            task(
                'wormbrain',
                interact,
                {
                    target: 'npc',
                    name: '^Wormbrain$',
                    option: '^Talk-to$',
                    at: { x: 3011, z: 3188, tolerance: 1, level: 0 },
                    unreachable: true,
                    choices: ['piece of map', 'could pay', '10,000 it is'],
                },
                ['Maze key', p3.some, p2.none, coins.ge(10000), '!Crandor map'],
            ),
            stage(
                ['Maze key', '!Silk', p3.none, p1.none, '!Crandor map', not(shieldHeld)],
                op('oracle-chest-search', 'Chest', 'Search', [3057, 9842, 1, 0], { on: [3057, 9841, 0], skip: 4 }),
                open('oracle-chest-open', 'Chest', [3057, 9842, 1, 0], { on: [3057, 9841, 0], skip: 4 }),
            ),
            stage(
                ['Maze key', four],
                open('oracle-door', 'Door', [3050, 9840, 1, 0], saidPage(oracleHint), { on: [3051, 9840, 0] }),
                talk('oracle', who('Oracle', [3015, 3503, 2, 0]), not(saidPage(oracleHint)), {
                    ch: ['piece of the map'],
                }),
            ),
            // --- Oziach: the shield hint, the Maze key and the map hints ---
            stage(
                '!Maze key',
                talk('oziach-a', OZIACH, {
                    skip: 3,
                    ch: [
                        'sell me some Rune plate',
                        'guildmaster of the Champions',
                        'how am I meant to prove',
                        'dragon, that sounds',
                        ...OZIACH_HINTS,
                    ],
                }),
                talk('oziach-b', OZIACH, { skip: 3, ch: OZIACH_HINTS }),
            ),
        ),
        // Walking in through the north Door (3191,3363) makes the Guild master greet the bot (a continue page), which can
        // cost the first talk; the second talk starts inside the guild.
        stage(
            not(begun(ID)),
            talk('guild-master-retry', GUILD_MASTER, { skip: 4, ch: ['Rune Plate mail'] }),
            talk('guild-master', GUILD_MASTER, { skip: 4, ch: ['Rune Plate mail'] }),
        ),
    ],
    // The quest tab and the map pieces, keys and shield gathered; planks, coins and the maze walk do not count.
    flags: {
        hired,
        key: 'Maze key',
        p1: p1.some,
        p2: p2.some,
        p3: p3.some,
        four,
        map: 'Crandor map',
        shield: shieldHeld,
        given,
    },
});
