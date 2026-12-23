// The Waterfall Quest plan both waterfall plans run (wiki/quests/waterfall-quest.md): fish + cook swordfish at
// Catherby, rope (Arhein), runes (Betty), bank the runes (the tomb refuses them), Almera, raft, Hudon, swim off,
// Hadley's book, Golrie's cellar (key, pebble), Glarial's tomb (amulet, urn), bank runes back, raft, rope rock + dead
// tree, ledge door, key crate, two doors, six pillars, statue, chalice. Phases are chosen from the held items, the
// quest tab and the position. A plan differs in the gear it wears after the tomb, how it gets that gear (its `prep`
// phases) and the checks that go with it.
import { sameSideOfDoor } from '@conductor/lib/area';
import { phase, type Phase, type PlanDef, type PlanView, type Predicate } from '@conductor/lib/plan';
import {
    at,
    bankAt,
    buy,
    dialog,
    eat,
    F,
    flee,
    interactUse,
    itemOp,
    ladderDown,
    ladderUp,
    locOp,
    one,
    openLoc,
    search,
    talkTo,
    talkUse,
    tile,
    unequipAll,
    upTo,
    walk,
    wear,
} from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { box, foodCount, has, hpFrac, inCombat, lastDone, lastIs, pz, px } from '@conductor/plans/lib/view';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import wait from '@conductor/tasks/wait';

export const Q = 'waterfall';
const FOODS = ['Swordfish', 'Tuna', 'Lobster', 'Salmon', 'Trout'];
/** Cooked food the pack starts the quest with: the rest of its 28 slots hold the gear (4), coins, rope, the book and the runes (3). */
const FOOD_STOCK = 18;
const FOOD_ORDER = ['Swordfish', 'Lobster', 'Salmon', 'Tuna', 'Trout'];
export const food = (v: PlanView) => foodCount(v, FOODS);
const inCellar = (v: PlanView) => box(v, 2505, 2555, 9550, 9590);
/** In Golrie's locked room, north of the cellar's door. */
const atGolrie = (v: PlanView) => sameSideOfDoor({ x: 2515, z: 9575 }, { x: 2515, z: 9577 }, { x: px(v), z: pz(v) });
const inTomb = (v: PlanView) => box(v, 2520, 2565, 9805, 9850);
export const inDungeon = (v: PlanView) => box(v, 2560, 2612, 9855, 9925);
const puzzleRoom = (v: PlanView) => box(v, 2560, 2575, 9902, 9925);
const onIsland = (v: PlanView) => box(v, 2510, 2514, 3476, 3481);
const onIslet = (v: PlanView) => box(v, 2511, 2513, 3465, 3468);
const onLedge = (v: PlanView) => box(v, 2510, 2512, 3462, 3464);
const surface = (v: PlanView) => pz(v) < 9000;
const runesMin = (v: PlanView) => Math.min(v.inv('Air rune'), v.inv('Earth rune'), v.inv('Water rune'));
const runesAny = (v: PlanView) => v.inv('Air rune') + v.inv('Earth rune') + v.inv('Water rune') > 0;
const bankRunes = (v: PlanView) =>
    Math.min(v.bank('Air rune') ?? 0, v.bank('Earth rune') ?? 0, v.bank('Water rune') ?? 0);
// Hadley's house and the wash-up bank south of the falls (where the swim lands)
const nearHadley = (v: PlanView) => box(v, 2505, 2535, 3405, 3440);
const nearCellarLadder = (v: PlanView) => box(v, 2525, 2540, 3150, 3160);
const geared = (v: PlanView) => v.state.equipment.length >= 3;
export const AMULET = "Glarial's amulet";
export const URN = "Glarial's urn";
const KEY = 'A key';
const PEBBLE = "Glarial's pebble";
const BOOK = 'Book on baxtorian';
const catherbyBank = { x: 2809, z: 3441, radius: 5 };
const northBank = { x: 2617, z: 3331, radius: 6 };
const EAT = '^(Swordfish|Tuna|Lobster|Salmon|Trout)$';
/** Cooked food to withdraw, best heal first, up to `total` of all kinds in the pack (an Iron Man holds Trout and Salmon, not Swordfish). */
const foodTake = (total: number): ReturnType<typeof upTo>[] =>
    FOOD_ORDER.map(item => ({ item, count: total, upTo: true, fillTo: { items: FOODS, count: total } }));

/**
 * Where a fight is waited out (unarmed or geared: the bot has auto-retaliate on), a pair of flee phases each, by spot.
 * The cellar's hobgoblins (28, one on the ladder landing), zombies and giant bats hunt a combat-46 account, which has no
 * weapon until after the tomb.
 */
const FIGHTS: { names: [string, string]; spot: { x: number; z: number; level: number }; where: Predicate }[] = [
    {
        names: ['dungeon-fight', 'dungeon-wait'],
        spot: { x: 2588, z: 9888, level: 0 },
        where: v => inDungeon(v) && px(v) >= 2580 && pz(v) <= 9892,
    },
    {
        names: ['giant-fight', 'giant-wait'],
        spot: { x: 2568, z: 9892, level: 0 },
        // south of the second door only: past it nothing attacks, and a flag still up would walk the bot back out
        where: v => inDungeon(v) && px(v) < 2580 && pz(v) <= 9901,
    },
    {
        names: ['cellar-fight', 'cellar-wait'],
        spot: { x: 2533, z: 9558, level: 0 },
        where: v => inCellar(v) && !atGolrie(v),
    },
    {
        names: ['golrie-fight', 'golrie-wait'],
        spot: { x: 2515, z: 9579, level: 0 },
        where: atGolrie,
    },
];

const pillar = (k: number, pillarX: number, pillarZ: number, stand: { x: number; z: number }) =>
    talkUse(
        `pillar-${k}`,
        ['^Air rune$', '^Earth rune$', '^Water rune$'],
        '^Pillar$',
        tile(pillarX, pillarZ),
        at(stand.x, stand.z, 1, 0),
        v => puzzleRoom(v) && has(v, AMULET) && v.inv('Air rune') === 7 - k,
        F(4),
    );

/** At the chalice with the urn and fewer than the 5 free slots its reward needs. */
const chaliceNeedsRoom = (v: PlanView) => inDungeon(v) && has(v, URN) && !has(v, AMULET) && px(v) >= 2596 && v.free < 5;

export interface WaterfallSpec {
    name: string;
    /** What the plan wears for the dungeon fights after the tomb; the first item held stands for all of it. */
    gear: string[];
    bankNeeds: PlanDef['bankNeeds'];
    needsUnless?: PlanDef['needsUnless'];
    /** When given, progress tags `gear` (after the quest tab) while it holds. */
    gearBought?: Predicate;
    /** Progress tags each quest item held (book, pebble, key, amulet, urn; after the runes). */
    itemTags?: boolean;
    /**
     * Phases spliced just before `unequip` (getting the gear). Their predicates may read this module's phase names
     * (waterfall-armour's read `v.runs('bank-start')`): a rename here must follow there.
     */
    prep?: Phase[];
    /** The plan's own end, instead of the quest done (waterfall-armour ends once its gear is bought). */
    until?: Predicate;
    /** A further conjunct of the unequip phase's `when`. */
    unequipExtra?: Predicate;
}

export function waterfallPlan(spec: WaterfallSpec): PlanDef {
    const { gear, gearBought, itemTags, unequipExtra } = spec;
    const gearHeld = (v: PlanView) => v.inv(gear[0]!) > 0;
    // The cellar is fought in the gear (the hobgoblins, zombies and bats hunt a combat-50 account: unarmed it took 1,500
    // ticks and 14 fish): it is carried from the start, worn from the book to the pebble, banked before the tomb.
    const cellarGear = (v: PlanView) => has(v, BOOK) && !has(v, PEBBLE) && !has(v, AMULET);
    const unequipWhen = (v: PlanView) =>
        v.state.equipment.length > 0 && v.free >= 4 && !has(v, URN) && !cellarGear(v) && !inCellar(v);
    return questPlan(Q, {
        name: spec.name,
        description:
            'Waterfall Quest: food, rope, runes, Almera, Hudon, Hadley book, Golrie cellar, Glarial tomb, falls, pillars, statue, chalice.',
        bankNeeds: spec.bankNeeds,
        ...(spec.until ? { until: v => spec.until!(v) || v.questDone(Q) } : {}),
        ...(spec.needsUnless ? { needsUnless: spec.needsUnless } : {}),
        // The stage as far as the client can show it (the quest varp is not published). The fish phases and the food
        // they gather do not enter, so a fish/bank cycle is no progress.
        progress: v =>
            [
                v.quest(Q),
                ...(gearBought ? [gearBought(v) ? 'gear' : ''] : []),
                has(v, 'Rope') ? 'rope' : '',
                runesMin(v) >= 6 || bankRunes(v) >= 6 ? 'runes' : '',
                ...(itemTags
                    ? [
                          has(v, BOOK) ? 'book' : '',
                          has(v, PEBBLE) ? 'pebble' : '',
                          has(v, KEY) ? 'key' : '',
                          has(v, AMULET) ? 'amulet' : '',
                          has(v, URN) ? 'urn' : '',
                      ]
                    : []),
                surface(v) ? (onIsland(v) || onIslet(v) || onLedge(v) ? 'island' : 'surface') : '',
                inCellar(v) ? 'cellar' : inTomb(v) ? 'tomb' : inDungeon(v) ? 'dungeon' : '',
            ].join('|'),
        phases: [
            // ---- the falls, latest stage first ----
            // the reward needs 5 free slots (the chalice refuses otherwise): shed food first
            // (one kind per drop: the drop names an item exactly, and the pack holds Salmon and Trout, not Swordfish)
            ...FOODS.map(kind =>
                phase(
                    items,
                    { drop: [{ item: `^${kind}$`, count: 6 }] },
                    {
                        name: `make-room-${kind.toLowerCase()}`,
                        when: v => chaliceNeedsRoom(v) && v.inv(kind) >= 6,
                        onFail: 'retry',
                        maxFails: 3,
                    },
                ),
            ),
            // The two locked doors, ahead of the fight phases: the Fire giants before them do not stop attacking, so a
            // fight there is left by going through. `escape` starts the use under attack; `expect` names the door's
            // message, so only a real pass is done (Golrie's key is also "A key").
            interactUse(
                'door2',
                '^A key$',
                '^Door$',
                at(2566, 9901, 1, 0),
                v => inDungeon(v) && has(v, KEY) && has(v, AMULET) && box(v, 2560, 2575, 9894, 9901),
                F(10),
                { tile: tile(2566, 9901), escape: true, expect: 'you open the door and walk through' },
            ),
            interactUse(
                'door1',
                '^A key$',
                '^Door$',
                at(2568, 9893, 1, 0),
                v => inDungeon(v) && has(v, KEY) && has(v, AMULET) && box(v, 2560, 2612, 9855, 9893),
                F(10),
                { tile: tile(2568, 9893), escape: true, expect: 'you open the door and walk through' },
            ),
            // Under attack in the dungeon (Skeletons 45 and Skeleton Mages by the key crate, Fire giants 86 by door 1) a
            // task will not start, so wait the fight out where we stand: a flee travel to the spot eats held food at low
            // HP while auto-retaliate (scimitar + adamant) fights back, and is done once out of combat.
            // (two phases per fight so each failed wait hands the turn to the other, never to "no phase applies")
            ...FIGHTS.flatMap(({ names, spot, where }) =>
                names.map(name => flee(name, spot, v => where(v) && inCombat(v), F(40), { tolerance: 3 })),
            ),
            talkUse(
                'chalice',
                [`^Glarial's urn$`],
                '^Chalice of eternity$',
                undefined,
                at(2603, 9912, 1, 0),
                v => inDungeon(v) && has(v, URN) && !has(v, AMULET) && px(v) >= 2596,
                F(4),
            ),
            talkUse(
                'statue',
                [`^Glarial's amulet$`],
                '^Statue of Glarial$',
                undefined,
                at(2565, 9915, 1, 0),
                v => puzzleRoom(v) && has(v, AMULET) && !runesAny(v),
                F(4),
            ),
            pillar(1, 2562, 9910, { x: 2563, z: 9910 }),
            pillar(2, 2562, 9912, { x: 2563, z: 9912 }),
            pillar(3, 2562, 9914, { x: 2563, z: 9914 }),
            pillar(4, 2569, 9910, { x: 2568, z: 9910 }),
            pillar(5, 2569, 9912, { x: 2568, z: 9912 }),
            pillar(6, 2569, 9914, { x: 2568, z: 9914 }),
            // the key lands a tick after the search: the view is stale right after it
            search(
                'key-crate',
                '^Crate$',
                tile(2589, 9888),
                at(2588, 9888),
                'large key|key',
                v => inDungeon(v) && !inCombat(v) && !has(v, KEY) && has(v, AMULET) && !lastDone(v, 'key-crate'),
                F(12),
            ),
            // the key lands a tick after the search: walk a few tiles so the next phase sees it
            walk(
                'dkey-settle',
                { x: 2590, z: 9886, level: 0 },
                v => inDungeon(v) && !has(v, KEY) && lastDone(v, 'key-crate'),
                F(2),
                { tolerance: 1 },
            ),
            eat('dungeon-eat', EAT, v => inDungeon(v) && !inCombat(v) && hpFrac(v) < 0.6 && food(v) > 0, {
                onFail: 'continue',
            }),
            walk(
                'ledge-door',
                { x: 2575, z: 9861, level: 0 },
                v => onLedge(v) && has(v, AMULET),
                { onFail: 'retry', maxFails: 3 },
                { tolerance: 1 },
            ),
            interactUse(
                'rope-tree',
                '^Rope$',
                '^Dead tree$',
                at(2512, 3466),
                v => onIslet(v) && has(v, 'Rope'),
                { onFail: 'retry', maxFails: 3 },
                { tile: tile(2512, 3465), unreachable: true },
            ),
            interactUse(
                'rope-rock',
                '^Rope$',
                '^Rock$',
                at(2512, 3477),
                v => onIsland(v) && has(v, AMULET) && has(v, 'Rope'),
                { onFail: 'retry', maxFails: 3 },
                { tile: tile(2512, 3468), unreachable: true },
            ),
            // after the tomb: runes (and food) back out of the bank
            // gear is allowed again once the tomb is behind us (the dungeon fights)
            bankAt(
                'bank-gear',
                northBank,
                {
                    keep: ['Coins', 'Rope', AMULET, URN],
                    take: [
                        { item: 'Air rune', count: 6 },
                        { item: 'Earth rune', count: 6 },
                        { item: 'Water rune', count: 6 },
                        ...one(...gear),
                        ...foodTake(14),
                    ],
                },
                v => has(v, AMULET) && has(v, URN) && surface(v) && !geared(v) && !gearHeld(v) && runesMin(v) < 6,
            ),
            bankAt(
                'bank-food',
                northBank,
                { take: foodTake(20) },
                v =>
                    has(v, AMULET) &&
                    has(v, URN) &&
                    surface(v) &&
                    geared(v) &&
                    food(v) < 20 &&
                    runesMin(v) >= 6 &&
                    !lastIs(v, 'bank-food'),
            ),
            wear('wear-cellar', gear, v => cellarGear(v) && gearHeld(v) && !geared(v), { onFail: 'continue' }),
            wear('wear', gear, v => has(v, AMULET) && has(v, URN) && gearHeld(v) && !inTomb(v), { onFail: 'continue' }),
            walk(
                'to-island-2',
                { x: 2512, z: 3478, level: 0 },
                v =>
                    has(v, AMULET) &&
                    has(v, URN) &&
                    has(v, 'Rope') &&
                    runesMin(v) >= 6 &&
                    geared(v) &&
                    surface(v) &&
                    !onIsland(v) &&
                    !onIslet(v) &&
                    !onLedge(v),
                { onFail: 'retry', maxFails: 3 },
                { tolerance: 1, met: [`quest:${Q}>=1`] },
            ),
            // ---- Glarial's tomb ----
            // Protocol: the roamers (Zombie 24, Skeleton 22, Moss giant 42) hit hard and the bot has no weapon. Under
            // attack and hurt: flee to the exit ladder (2555, 9844), climb out, eat to full, re-enter by the pebble.
            ladderUp(
                'tomb-bail',
                at(2555, 9844),
                // with nothing to eat it goes back for food as soon as the way in would refuse it
                v =>
                    inTomb(v) &&
                    !inCombat(v) &&
                    hpFrac(v) < (food(v) > 0 ? 0.5 : 0.8) &&
                    box(v, 2550, 2557, 9840, 9848),
                { onFail: 'retry', maxFails: 3 },
            ),
            flee('tomb-flee', { x: 2555, z: 9844, level: 0 }, v => inTomb(v) && inCombat(v), F(4), { tolerance: 1 }),
            eat('tomb-eat', EAT, v => inTomb(v) && !inCombat(v) && hpFrac(v) < 0.6 && food(v) > 0, {
                onFail: 'continue',
            }),
            // the position is a tick stale after the climb: do not climb a ladder that is no longer there
            ladderUp(
                'tomb-exit',
                at(2555, 9844),
                v => inTomb(v) && has(v, AMULET) && has(v, URN) && !lastDone(v, 'tomb-exit'),
                { onFail: 'retry', maxFails: 3 },
            ),
            walk(
                'exit-settle',
                { x: 2561, z: 3448, level: 0 },
                v => inTomb(v) && lastDone(v, 'tomb-exit'),
                { onFail: 'retry', maxFails: 2 },
                { tolerance: 1 },
            ),
            search(
                'tomb-urn',
                '^Tomb of glarial$',
                undefined,
                at(2541, 9811),
                undefined,
                v => inTomb(v) && has(v, AMULET) && !has(v, URN),
                { onFail: 'retry', maxFails: 3 },
            ),
            locOp(
                'tomb-chest',
                '^(Closed|Open) chest$',
                '^(Open|Search)$',
                at(2530, 9845),
                v => inTomb(v) && !has(v, AMULET),
                {
                    onFail: 'retry',
                    maxFails: 3,
                },
            ),
            eat(
                'surface-eat',
                EAT,
                v => surface(v) && has(v, PEBBLE) && !has(v, URN) && !runesAny(v) && hpFrac(v) < 0.8 && food(v) >= 9,
                { onFail: 'continue' },
            ),
            // the pebble teleports into the tomb: interact ends on the move (talk walks back out to its tile)
            interactUse(
                'tombstone',
                "^Glarial's pebble$",
                '^Tombstone of glarial$',
                at(2560, 3444),
                v =>
                    has(v, PEBBLE) &&
                    !has(v, URN) &&
                    !runesAny(v) &&
                    surface(v) &&
                    food(v) >= 8 &&
                    hpFrac(v) >= 0.8 &&
                    v.state.equipment.length === 0 &&
                    !gearHeld(v),
                F(4),
            ),
            // the tomb refuses runes: bank them (Ardougne North) before it
            bankAt(
                'bank-runes',
                northBank,
                { keep: ['Coins', 'Rope', ...FOODS, ...gear] },
                // Law and Fire too: a teleport kit left in the pack is refused like the quest's own runes
                v => (runesAny(v) || v.inv('Law rune') + v.inv('Fire rune') > 0) && !has(v, AMULET) && surface(v),
            ),
            // the tomb refuses the gear too, worn or carried: bank it (and top the food up) between the cellar and the tomb
            bankAt(
                'bank-gear-off',
                northBank,
                { keep: ['Coins', 'Rope', BOOK, PEBBLE, AMULET, ...FOODS], take: foodTake(22) },
                // also with the amulet: the urn is still in the tomb
                v =>
                    has(v, PEBBLE) &&
                    !has(v, URN) &&
                    surface(v) &&
                    v.state.equipment.length === 0 &&
                    // or the tomb was left with too little to eat to go in again
                    (gearHeld(v) || food(v) < 8) &&
                    !lastIs(v, 'bank-gear-off'),
            ),
            // ---- Golrie's cellar ----
            openLoc('cell-door', '^Door$', at(2515, 9577), v => atGolrie(v) && has(v, PEBBLE), {
                onFail: 'retry',
                maxFails: 3,
            }),
            ladderUp('cellar-up', at(2533, 9556), v => inCellar(v) && !atGolrie(v) && has(v, PEBBLE), {
                onFail: 'retry',
                maxFails: 3,
            }),
            // Golrie's talk ends where its script pauses (the dialog closes for the search of the junk, a few ticks before
            // the pebble page opens): stand still, as a step cancels the script, until the pebble or the next page
            phase(
                wait,
                { ticks: 20 },
                {
                    name: 'golrie-settle',
                    when: v =>
                        atGolrie(v) &&
                        !has(v, PEBBLE) &&
                        has(v, KEY) &&
                        lastDone(v, 'golrie') &&
                        !v.state.dialog.isOpen,
                    until: v => has(v, PEBBLE) || v.state.dialog.isOpen,
                    onFail: 'retry',
                    maxFails: 2,
                },
            ),
            dialog('golrie-dialog', v => atGolrie(v) && !has(v, PEBBLE) && has(v, KEY) && v.state.dialog.isOpen, {
                onFail: 'continue',
            }),
            talkTo(
                'golrie',
                { npc: '^Golrie$', at: at(2515, 9579, 2, 0) },
                v => atGolrie(v) && !has(v, PEBBLE) && has(v, KEY),
                { onFail: 'retry', maxFails: 3 },
            ),
            talkUse(
                'cell-key',
                ['^A key$'],
                '^Door$',
                tile(2515, 9575),
                at(2515, 9575, 1, 0),
                v => inCellar(v) && !atGolrie(v) && !has(v, PEBBLE) && has(v, KEY),
                F(4),
            ),
            // the key lands a tick after the search: the view is stale right after it (see key-settle)
            search(
                'cellar-crate',
                '^Crate$',
                tile(2548, 9565),
                at(2548, 9566),
                'key',
                v => inCellar(v) && !has(v, PEBBLE) && !has(v, KEY) && !lastIs(v, 'cellar-crate'),
                { onFail: 'retry', maxFails: 3 },
            ),
            walk(
                'key-settle',
                { x: 2545, z: 9566, level: 0 },
                v => inCellar(v) && !has(v, KEY) && lastDone(v, 'cellar-crate'),
                { onFail: 'retry', maxFails: 2 },
                { tolerance: 1 },
            ),
            ladderDown(
                'cellar-down',
                at(2533, 3156),
                v =>
                    has(v, BOOK) &&
                    !has(v, PEBBLE) &&
                    !has(v, KEY) &&
                    !has(v, AMULET) &&
                    surface(v) &&
                    nearCellarLadder(v),
                { onFail: 'retry', maxFails: 3 },
            ),
            walk(
                'to-cellar',
                { x: 2533, z: 3157, level: 0 },
                v =>
                    has(v, BOOK) &&
                    lastIs(v, 'read-book', 'to-cellar') &&
                    !has(v, PEBBLE) &&
                    !has(v, KEY) &&
                    !has(v, AMULET) &&
                    surface(v) &&
                    !nearCellarLadder(v),
                { onFail: 'retry', maxFails: 3 },
                { tolerance: 1 },
            ),
            // reading again is harmless; the last phase orders it ahead of the walk to the cellar
            itemOp(
                'read-book',
                '^Book on baxtorian$',
                '^Read$',
                v =>
                    has(v, BOOK) &&
                    !lastIs(v, 'read-book', 'to-cellar') &&
                    !has(v, PEBBLE) &&
                    !has(v, KEY) &&
                    !has(v, AMULET) &&
                    surface(v) &&
                    !nearCellarLadder(v),
            ),
            // the book lands a tick after the search: wait it out (a walk down the stairs) so read-book sees it
            walk(
                'book-settle',
                { x: 2518, z: 3431, level: 0 },
                v => !has(v, BOOK) && lastDone(v, 'bookcase'),
                { onFail: 'retry', maxFails: 2 },
                { tolerance: 1 },
            ),
            search(
                'bookcase',
                '^Bookcase$',
                tile(2520, 3426),
                at(2519, 3427, 1, 1),
                'Book on Baxtorian',
                v =>
                    !has(v, BOOK) &&
                    !has(v, PEBBLE) &&
                    !has(v, AMULET) &&
                    surface(v) &&
                    nearHadley(v) &&
                    !lastDone(v, 'bookcase'),
                { onFail: 'retry', maxFails: 3 },
            ),
            // ---- island ----
            locOp(
                'swim',
                '^Rock$',
                'wim',
                at(2512, 3477),
                v => onIsland(v) && !has(v, AMULET) && lastIs(v, 'hudon-talk', 'hudon-dialog'),
                { onFail: 'retry', maxFails: 3 },
                { tile: tile(2512, 3468), unreachable: true, expect: 'washed downstream' },
            ),
            dialog('hudon-dialog', v => onIsland(v) && !has(v, AMULET) && v.state.dialog.isOpen, {
                onFail: 'continue',
            }),
            // Hudon's tile is off the island: Talk-to is an approach op, so take it unreachable from inside the island zone
            phase(
                interact,
                {
                    target: 'npc',
                    name: '^Hudon$',
                    option: '^Talk-?to$',
                    unreachable: true,
                    at: at(2512, 3478),
                },
                {
                    name: 'hudon-talk',
                    when: v => onIsland(v) && !has(v, AMULET) && !lastIs(v, 'hudon-talk', 'hudon-dialog'),
                    onFail: 'continue',
                },
            ),
            walk(
                'to-island-1',
                { x: 2512, z: 3478, level: 0 },
                v =>
                    v.quest(Q) === 'started' &&
                    !has(v, BOOK) &&
                    !has(v, PEBBLE) &&
                    !has(v, AMULET) &&
                    surface(v) &&
                    !nearHadley(v) &&
                    !onIsland(v),
                { onFail: 'retry', maxFails: 3 },
                { tolerance: 1, met: [`quest:${Q}>=1`] },
            ),
            talkTo(
                'almera',
                { npc: '^Almera$', at: at(2522, 3496, 2, 0) },
                v => v.quest(Q) === 'none' && has(v, 'Rope') && food(v) >= 8 && bankRunes(v) >= 6,
                { onFail: 'retry', maxFails: 3 },
                { choices: ['How can I help'] },
            ),
            ...(spec.prep ?? []),
            unequipAll('unequip', unequipExtra ? v => unequipWhen(v) && unequipExtra(v) : unequipWhen, {
                onFail: 'continue',
            }),
            // start: strip the gear (the tomb refuses it) and bank what the account has; the coins, when banked, are
            // for Arhein's rope and Betty's runes
            bankAt(
                'bank-start',
                catherbyBank,
                {
                    keep: ['Harpoon', 'Coins', ...gear],
                    take: [upTo('Rope', 1), upTo('Coins', 95), ...foodTake(FOOD_STOCK)],
                },
                v =>
                    v.quest(Q) === 'none' &&
                    !has(v, 'Rope') &&
                    food(v) < FOOD_STOCK &&
                    v.state.equipment.length === 0 &&
                    !lastIs(v, 'bank-start'),
            ),
            // ---- errands ----
            buy(
                'buy-runes',
                'Betty',
                { x: 3012, z: 3259 },
                [
                    { item: 'Air rune', count: 6 },
                    { item: 'Earth rune', count: 6 },
                    { item: 'Water rune', count: 6 },
                ],
                v => v.quest(Q) === 'none' && runesMin(v) < 6 && bankRunes(v) < 6 && has(v, 'Rope') && food(v) >= 8,
                { onFail: 'retry', maxFails: 3 },
            ),
            buy(
                'buy-rope',
                'Arhein',
                { x: 2803, z: 3430 },
                one('Rope'),
                v => v.quest(Q) === 'none' && !has(v, 'Rope') && food(v) >= FOOD_STOCK,
                { onFail: 'retry', maxFails: 3 },
            ),
            phase(
                cooking,
                { food: 'Raw tuna', area: { x: 2817, z: 3444, radius: 6 }, dropBurnt: true },
                { name: 'cook-tuna', when: v => has(v, 'Raw tuna'), onFail: 'continue' },
            ),
            phase(
                cooking,
                { food: 'Raw swordfish', area: { x: 2817, z: 3444, radius: 6 }, dropBurnt: true },
                { name: 'cook-swordfish', when: v => has(v, 'Raw swordfish'), onFail: 'continue' },
            ),
            phase(
                fishing,
                // every tile the Catherby spots hop between (wiki/resources/fishing-spot/rarefish.md)
                { method: 'harpoon', onFull: 'stop', area: { x: 2848, z: 3427, radius: 16 } },
                {
                    name: 'fish',
                    when: v =>
                        v.quest(Q) === 'none' &&
                        food(v) < FOOD_STOCK &&
                        has(v, 'Harpoon') &&
                        !has(v, /^raw /i) &&
                        v.free > 0,
                },
            ),
        ],
    });
}
