// The Waterfall Quest in gear (wiki/quests/waterfall-quest.md): fish and cook at Catherby, rope (Arhein), runes (Betty),
// bank the runes (the tomb refuses them), Almera, raft, Hudon, swim off, Hadley's book, Golrie's cellar (key, pebble),
// Glarial's tomb (amulet, urn), bank runes back, raft, rope on rock and dead tree, ledge door, key crate, two doors, six
// pillars, statue, chalice. The quest tab, the items held and the position say where it stands.
// Two plans run it: waterfall-armour buys the gear, waterfall-quest does the quest. They differ in the spec below.
import { sameSideOfDoor } from '@conductor/lib/area';
import type { PlanDef, PlanView } from '@conductor/lib/plan';
import {
    all,
    any,
    bank,
    begun,
    buy,
    type Cond,
    cont,
    dialogOpen,
    down,
    drop,
    eat,
    flee,
    go,
    held,
    inBox,
    inCombat,
    inv,
    item,
    just,
    lastDone,
    not,
    one,
    op,
    open,
    posX,
    posZ,
    questSteps,
    search,
    stage,
    started,
    type Step,
    talk,
    tally,
    task,
    up,
    upTo,
    use,
    useEach,
    wear,
    who,
} from '@conductor/plans/lib/quest-steps';
import { foodCount, hpFrac, px, pz } from '@conductor/plans/lib/view';
import {
    AMULET,
    BOOK,
    inCellar,
    inFalls,
    inTomb,
    KEY,
    onIsland,
    onIslet,
    onLedge,
    PEBBLE,
    PILLARS,
    pillarRoom,
    RUNES,
    URN,
} from '@conductor/plans/lib/waterfall-map';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import wait from '@conductor/tasks/wait';

export const Q = 'waterfall';
const FOODS = ['Swordfish', 'Tuna', 'Lobster', 'Salmon', 'Trout'];
/** Cooked food the pack starts the quest with: the rest of its 28 slots hold the gear (4), coins, rope, the book and the runes (3). */
const FOOD_STOCK = 18;
const EAT = `^(${FOODS.join('|')})$`;
const food = tally(v => foodCount(v, FOODS));
/** Cooked food to withdraw, best heal first, up to `count` of all kinds in the pack (an Iron Man holds Trout and Salmon, not Swordfish). */
const foodTake = (count: number) =>
    ['Swordfish', 'Lobster', 'Salmon', 'Tuna', 'Trout'].map(kind => ({
        item: kind,
        count,
        upTo: true,
        fillTo: { items: FOODS, count },
    }));
const hurt =
    (share: number): Cond =>
    v =>
        hpFrac(v) < share;

const surface = posZ.lt(9000);
/** In Golrie's locked room, north of the cellar's door. */
const atGolrie: Cond = v => sameSideOfDoor({ x: 2515, z: 9575 }, { x: 2515, z: 9577 }, { x: px(v), z: pz(v) });
const onRiver = any(onIsland, onIslet, onLedge);
/** Hadley's house and the wash-up bank south of the falls, where the swim lands. */
const nearHadley = inBox(2505, 2535, 3405, 3440);
const nearCellarLadder = inBox(2525, 2540, 3150, 3160);
const chaliceSide = posX.ge(2596);
const CATHERBY_BANK = { x: 2809, z: 3441, radius: 5 };
const NORTH_BANK = { x: 2617, z: 3331, radius: 6 };
const RANGE = { x: 2817, z: 3444, radius: 6 };

const runeSets = (count: (v: PlanView, rune: string) => number) => tally(v => Math.min(...RUNES.map(r => count(v, r))));
const runesHeld = runeSets((v, r) => v.inv(r));
const runesBanked = runeSets((v, r) => v.bank(r) ?? 0);
const anyRune = any(...RUNES);
const SIX_EACH = RUNES.map(rune => ({ item: rune, count: 6 }));
const geared: Cond = v => v.state.equipment.length >= 3;
const bare: Cond = v => v.state.equipment.length === 0;
const treasure = all(AMULET, URN);
/** Before the cellar's key: Golrie, his pebble and the tomb are all to come. */
const beforeKey = all(`!${PEBBLE}`, `!${KEY}`, `!${AMULET}`);
const fresh = not(begun(Q));

/**
 * Where a fight is waited out (unarmed or geared: the bot has auto-retaliate on), a pair of flee steps each, by spot, so
 * that a failed wait hands the turn to the other. In the cellar hobgoblins (28, one on the ladder's landing), zombies and
 * giant bats hunt a combat-46 account, which has no weapon until after the tomb; in the falls' dungeon Skeletons (45) and
 * Skeleton Mages stand by the key crate and Fire giants (86) by the first door. The walk eats at low Hitpoints.
 */
const FIGHTS: { names: [string, string]; spot: [number, number]; where: Cond }[] = [
    {
        names: ['dungeon-fight', 'dungeon-wait'],
        spot: [2588, 9888],
        where: all(inFalls, posX.ge(2580), posZ.le(9892)),
    },
    {
        names: ['giant-fight', 'giant-wait'],
        spot: [2568, 9892],
        // south of the second door only: past it nothing attacks, and a flag still up would walk the bot back out
        where: all(inFalls, posX.lt(2580), posZ.le(9901)),
    },
    { names: ['cellar-fight', 'cellar-wait'], spot: [2533, 9558], where: all(inCellar, not(atGolrie)) },
    { names: ['golrie-fight', 'golrie-wait'], spot: [2515, 9579], where: atGolrie },
];
/** Through a locked door of the falls, under attack too: only its own message is a pass (Golrie's key has the same name). */
const lockedDoor = (name: string, x: number, z: number, before: Cond) =>
    use(name, KEY, 'Door', [x, z, 1, 0], [KEY, AMULET, before], {
        on: [x, z],
        escape: true,
        expect: 'you open the door and walk through',
        skip: 10,
    });
/** A walk of a few tiles after a search: the item lands a tick later, and the next step is chosen by what is held. */
const settle = (name: string, x: number, z: number, when: Cond) =>
    go(name, { x, z, level: 0 }, when, { tol: 1, retry: 2 });

interface WaterfallSpec {
    name: string;
    /** Worn for the cellar and for the falls' dungeon; the first item held stands for all of it. */
    gear: string[];
    bankNeeds: PlanDef['bankNeeds'];
    needsUnless?: PlanDef['needsUnless'];
    /** The gear is bought: a mark of progress. */
    gearBought?: Cond;
    /** So is each of the quest's items held. */
    itemFlags?: boolean;
    /** Steps before the gear comes off for the start (buying it). They may name this file's phases. */
    prep?: Step[];
    /** The plan's own end, instead of the quest done. */
    until?: Cond;
    /** When the gear may come off besides. */
    unequipExtra?: Cond;
}

export function waterfallPlan({
    gear,
    prep = [],
    until,
    gearBought,
    itemFlags,
    unequipExtra,
    ...spec
}: WaterfallSpec): PlanDef {
    const gearHeld = held(gear[0]!);
    // The cellar is fought in the gear (unarmed it took 1,500 ticks and 14 fish): carried from the start, worn from the
    // book to the pebble, banked before the tomb.
    const cellarGear = all(BOOK, `!${PEBBLE}`, `!${AMULET}`);
    return questSteps(Q, {
        ...spec,
        description:
            'Waterfall Quest: food, rope, runes, Almera, Hudon, Hadley book, Golrie cellar, Glarial tomb, falls, pillars, statue, chalice.',
        ...(until && { until: any(until, v => v.questDone(Q)) }),
        fails: { retry: 3 },
        // The food does not count, so a round of fishing and banking is no progress.
        flags: {
            ...(gearBought && { gear: gearBought }),
            rope: 'Rope',
            runes: any(runesHeld.ge(6), runesBanked.ge(6)),
            ...(itemFlags && { book: BOOK, pebble: PEBBLE, key: KEY, amulet: AMULET, urn: URN }),
            island: all(surface, onRiver),
            surface: all(surface, not(onRiver)),
            cellar: inCellar,
            tomb: inTomb,
            dungeon: inFalls,
        },
        steps: [
            // ---- the falls, latest stage first ----
            stage(
                inFalls,
                // the chalice's reward needs 5 free slots (one kind a drop: it names an item exactly)
                FOODS.map(kind =>
                    drop(
                        `make-room-${kind.toLowerCase()}`,
                        [{ item: kind, count: 6 }],
                        [URN, `!${AMULET}`, chaliceSide, v => v.free < 5, inv(kind).ge(6)],
                    ),
                ),
                // Ahead of the fights: the Fire giants before the doors do not stop attacking, so one is left by going through.
                lockedDoor('door2', 2566, 9901, inBox(2560, 2575, 9894, 9901)),
                lockedDoor('door1', 2568, 9893, posZ.le(9893)),
            ),
            FIGHTS.flatMap(({ names, spot: [x, z], where }) =>
                names.map(name => flee(name, { x, z, level: 0 }, [where, inCombat], { skip: 40, tol: 3 })),
            ),
            stage(
                inFalls,
                useEach('chalice', [URN], 'Chalice of eternity', [2603, 9912, 1, 0], [URN, `!${AMULET}`, chaliceSide], {
                    skip: 4,
                }),
                stage(
                    [pillarRoom, AMULET],
                    useEach('statue', [AMULET], 'Statue of Glarial', [2565, 9915, 1, 0], not(anyRune), { skip: 4 }),
                    PILLARS.map(([x, z, stand], i) =>
                        useEach(`pillar-${i + 1}`, RUNES, 'Pillar', [stand, z, 1, 0], inv('Air rune').is(6 - i), {
                            on: [x, z],
                            skip: 4,
                        }),
                    ),
                ),
                stage(
                    `!${KEY}`,
                    search('key-crate', 'Crate', [2588, 9888], [not(inCombat), AMULET, not(lastDone('key-crate'))], {
                        on: [2589, 9888],
                        expect: 'large key|key',
                        skip: 12,
                    }),
                    go('dkey-settle', { x: 2590, z: 9886, level: 0 }, lastDone('key-crate'), { tol: 1, skip: 2 }),
                ),
                eat('dungeon-eat', EAT, [not(inCombat), hurt(0.6), food.some], { skip: true }),
            ),
            go('ledge-door', { x: 2575, z: 9861, level: 0 }, [onLedge, AMULET], { tol: 1 }),
            use('rope-tree', 'Rope', 'Dead tree', [2512, 3466], [onIslet, 'Rope'], {
                on: [2512, 3465],
                unreachable: true,
            }),
            use('rope-rock', 'Rope', 'Rock', [2512, 3477], [onIsland, AMULET, 'Rope'], {
                on: [2512, 3468],
                unreachable: true,
            }),
            // ---- after the tomb: gear, runes and food back out of the bank ----
            stage(
                [treasure, surface],
                bank(
                    'bank-gear',
                    NORTH_BANK,
                    { keep: ['Coins', 'Rope', AMULET, URN], take: [...SIX_EACH, ...one(...gear), ...foodTake(14)] },
                    [not(geared), not(gearHeld), runesHeld.lt(6)],
                    { bare: true },
                ),
                bank(
                    'bank-food',
                    NORTH_BANK,
                    { take: foodTake(20) },
                    [geared, food.lt(20), runesHeld.ge(6), not(just('bank-food'))],
                    { bare: true },
                ),
            ),
            wear('wear-cellar', gear, [cellarGear, gearHeld, not(geared)], { skip: true }),
            wear('wear', gear, [treasure, gearHeld, not(inTomb)], { skip: true }),
            go(
                'to-island-2',
                { x: 2512, z: 3478, level: 0 },
                [treasure, 'Rope', runesHeld.ge(6), geared, surface, not(onRiver)],
                { tol: 1, p: { met: [`quest:${Q}>=1`] } },
            ),
            // ---- Glarial's tomb: no weapon, and the Zombie (24), Skeleton (22) and Moss giant (42) roam it ----
            stage(
                inTomb,
                // Under attack and hurt: to the ladder, out, eat to full, in again by the pebble. With nothing to eat it goes
                // back for food as soon as the way in would refuse it.
                up(
                    'tomb-bail',
                    [2555, 9844],
                    [not(inCombat), v => hpFrac(v) < (food.some(v) ? 0.5 : 0.8), inBox(2550, 2557, 9840, 9848)],
                ),
                flee('tomb-flee', { x: 2555, z: 9844, level: 0 }, inCombat, { tol: 1, skip: 4 }),
                eat('tomb-eat', EAT, [not(inCombat), hurt(0.6), food.some], { skip: true }),
                // the position is a tick stale after the climb: do not climb a ladder that is no longer there
                up('tomb-exit', [2555, 9844], [treasure, not(lastDone('tomb-exit'))]),
                settle('exit-settle', 2561, 3448, lastDone('tomb-exit')),
                search('tomb-urn', 'Tomb of glarial', [2541, 9811], [AMULET, `!${URN}`]),
                op('tomb-chest', '^(Closed|Open) chest$', '^(Open|Search)$', [2530, 9845], `!${AMULET}`),
            ),
            stage(
                surface,
                stage(
                    [PEBBLE, `!${URN}`],
                    eat('surface-eat', EAT, [not(anyRune), hurt(0.8), food.ge(9)], { skip: true }),
                    // the pebble teleports into the tomb: interact ends on the move (talk walks back out to its tile)
                    use(
                        'tombstone',
                        PEBBLE,
                        'Tombstone of glarial',
                        [2560, 3444],
                        [not(anyRune), food.ge(8), not(hurt(0.8)), bare, not(gearHeld)],
                        { skip: 4 },
                    ),
                ),
                // The tomb refuses runes, a teleport kit's Law and Fire runes too.
                bank(
                    'bank-runes',
                    NORTH_BANK,
                    { keep: ['Coins', 'Rope', ...FOODS, ...gear] },
                    [any(anyRune, 'Law rune', 'Fire rune'), `!${AMULET}`],
                    { bare: true },
                ),
                // And the gear, worn or carried; also with the amulet, when the urn is still in the tomb.
                bank(
                    'bank-gear-off',
                    NORTH_BANK,
                    { keep: ['Coins', 'Rope', BOOK, PEBBLE, AMULET, ...FOODS], take: foodTake(22) },
                    [
                        PEBBLE,
                        `!${URN}`,
                        bare,
                        // or the tomb was left with too little to eat to go in again
                        any(gearHeld, food.lt(8)),
                        not(just('bank-gear-off')),
                    ],
                    { bare: true },
                ),
            ),
            // ---- Golrie's cellar ----
            open('cell-door', 'Door', [2515, 9577], [atGolrie, PEBBLE]),
            up('cellar-up', [2533, 9556], [inCellar, not(atGolrie), PEBBLE]),
            stage(
                [atGolrie, `!${PEBBLE}`, KEY],
                // His talk ends where the script pauses (the dialog closes for the search of the junk, a few ticks before the
                // pebble's page opens): stand still, as a step cancels the script, until the pebble or the next page.
                task('golrie-settle', wait, { ticks: 20 }, [lastDone('golrie'), not(dialogOpen)], {
                    until: any(PEBBLE, dialogOpen),
                    retry: 2,
                }),
                cont('golrie-dialog', dialogOpen, { skip: true }),
                talk('golrie', who('Golrie', [2515, 9579, 2, 0])),
            ),
            stage(
                [inCellar, `!${PEBBLE}`],
                useEach('cell-key', [KEY], 'Door', [2515, 9575, 1, 0], [not(atGolrie), KEY], {
                    on: [2515, 9575],
                    skip: 4,
                }),
                search('cellar-crate', 'Crate', [2548, 9566], [`!${KEY}`, not(just('cellar-crate'))], {
                    on: [2548, 9565],
                    expect: 'key',
                }),
            ),
            settle('key-settle', 2545, 9566, all(inCellar, `!${KEY}`, lastDone('cellar-crate'))),
            stage(
                [BOOK, beforeKey, surface],
                down('cellar-down', [2533, 3156], nearCellarLadder),
                stage(
                    not(nearCellarLadder),
                    go('to-cellar', { x: 2533, z: 3157, level: 0 }, just('read-book', 'to-cellar'), { tol: 1 }),
                    // reading again is harmless; the last phase orders it ahead of the walk to the cellar
                    item('read-book', BOOK, 'Read', not(just('read-book', 'to-cellar')), { bare: true }),
                ),
            ),
            // ---- Hadley's house, the island ----
            settle('book-settle', 2518, 3431, all(`!${BOOK}`, lastDone('bookcase'))),
            search(
                'bookcase',
                'Bookcase',
                [2519, 3427, 1, 1],
                [`!${BOOK}`, `!${PEBBLE}`, `!${AMULET}`, surface, nearHadley, not(lastDone('bookcase'))],
                { on: [2520, 3426], expect: 'Book on Baxtorian' },
            ),
            stage(
                [onIsland, `!${AMULET}`],
                op('swim', 'Rock', /wim/, [2512, 3477], just('hudon-talk', 'hudon-dialog'), {
                    on: [2512, 3468],
                    unreachable: true,
                    expect: 'washed downstream',
                }),
                cont('hudon-dialog', dialogOpen, { skip: true }),
                // Hudon's tile is off the island: an approach op, sent from inside the island zone
                task(
                    'hudon-talk',
                    interact,
                    {
                        target: 'npc',
                        name: '^Hudon$',
                        option: '^Talk-?to$',
                        unreachable: true,
                        at: { x: 2512, z: 3478, tolerance: 1 },
                    },
                    not(just('hudon-talk', 'hudon-dialog')),
                    { skip: true },
                ),
            ),
            go(
                'to-island-1',
                { x: 2512, z: 3478, level: 0 },
                [started(Q), `!${BOOK}`, `!${PEBBLE}`, `!${AMULET}`, surface, not(nearHadley), not(onIsland)],
                { tol: 1, p: { met: [`quest:${Q}>=1`] } },
            ),
            talk('almera', who('Almera', [2522, 3496, 2, 0]), [fresh, 'Rope', food.ge(8), runesBanked.ge(6)], {
                ch: ['How can I help'],
            }),
            // ---- the start: strip, bank, food, rope, runes ----
            prep,
            task(
                'unequip',
                items,
                { unequip: ['all'] },
                [
                    not(bare),
                    v => v.free >= 4,
                    `!${URN}`,
                    not(cellarGear),
                    not(inCellar),
                    ...(unequipExtra ? [unequipExtra] : []),
                ],
                { skip: true },
            ),
            stage(
                fresh,
                // the coins, when banked, are for Arhein's rope and Betty's runes
                bank(
                    'bank-start',
                    CATHERBY_BANK,
                    {
                        keep: ['Harpoon', 'Coins', ...gear],
                        take: [upTo('Rope', 1), upTo('Coins', 95), ...foodTake(FOOD_STOCK)],
                    },
                    ['!Rope', food.lt(FOOD_STOCK), bare, not(just('bank-start'))],
                    { bare: true },
                ),
                buy('buy-runes', 'Betty', { x: 3012, z: 3259 }, SIX_EACH, [
                    runesHeld.lt(6),
                    runesBanked.lt(6),
                    'Rope',
                    food.ge(8),
                ]),
                buy('buy-rope', 'Arhein', { x: 2803, z: 3430 }, one('Rope'), ['!Rope', food.ge(FOOD_STOCK)]),
            ),
            ['tuna', 'swordfish'].map(fish =>
                task(`cook-${fish}`, cooking, { food: `Raw ${fish}`, area: RANGE, dropBurnt: true }, `Raw ${fish}`, {
                    skip: true,
                }),
            ),
            task(
                'fish',
                fishing,
                // every tile the Catherby spots hop between (wiki/resources/fishing-spot/rarefish.md)
                { method: 'harpoon', onFull: 'stop', area: { x: 2848, z: 3427, radius: 16 } },
                [fresh, food.lt(FOOD_STOCK), 'Harpoon', not(held(/^raw /i)), v => v.free > 0],
                { bare: true },
            ),
        ],
    });
}
