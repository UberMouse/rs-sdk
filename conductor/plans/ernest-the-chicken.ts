// Ernest the Chicken (server/content/scripts/quests/quest_haunted/scripts/quest_haunted.rs2, areas/area_draynor/
// scripts/{veronica,professor_oddenstein}.rs2):
//   Veronica (start) -> Spade, Poison (ground floor), Fish food (first floor) -> Poison on Fish food -> pour it in the
//   fountain, search it (Pressure gauge) -> Spade on the compost heap (Key) -> Key on the closet door, Rubber tube,
//   Key again to get out -> ladder in the west garden to the lever basement -> Oil can (lever puzzle) -> back up ->
//   stairs to the top floor -> Professor Oddenstein (stage 1: asks for the parts, stage 2: takes them).
// Restart-safe: phases come from held items, the quest tab, the floor and the position. The lever basement keeps its
// lever bits only on the server, so its steps are keyed on (where the bot stands, the step that just finished or
// failed, v.last): the ladder resets every lever, and a basement position no step knows climbs out and starts over.
// Start: a weapon (the manor fights back). Manor facts: learnings/draynor-manor.md (the front door
// opens from the south only; the back door at (3123,3360) leaves).
import {
    all,
    any,
    type Cond,
    down,
    floor,
    get,
    inBox,
    inv,
    mix,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    search,
    stairs,
    started,
    talk,
    total,
    up,
    use,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';

const ID = 'haunted';
const basement = all(posZ.gt(9700), posX.gt(3085), posX.lt(3125));
const closet = within(3110, 3367, 2, 0);
// The oil can room: where the can lies and where its door opens from.
const canRoom = inBox(3090, 3099, 9753, 9757);
const allThree = all('Pressure gauge', 'Oil can', 'Rubber tube');
const noItem = (...names: string[]) => total(...names.map(n => inv(n))).none;

// ---- the lever basement ----
// Lever bits (A..F = 0..5, pulled = down), doors, and the solution found by search over the script's conditions:
//   pull A, B; door 4-7 (to the east hall E4); pull D; door 4-5; door 5-8 (back to the entry hall H); pull A, B again;
//   door 5-8 (to R5), 5-6, 3-6 (to R3); pull E, F; door 2-3, 1-2 (E4); pull C; 1-2 back, 2-3; pull E; 2-3; 2-5; 5-8
//   (H); 8-9 (oil can room).
// Door landings are exact (the door script teleports to the tile on the far side); a pull leaves the bot within one
// tile of the lever.
const LEVER = {
    A: [3108, 9745],
    B: [3118, 9752],
    C: [3112, 9760],
    D: [3108, 9767],
    E: [3097, 9767],
    F: [3096, 9765],
} as const;
const DOOR = {
    47: [3108, 9758],
    45: [3105, 9760],
    58: [3102, 9758],
    56: [3100, 9760],
    36: [3097, 9763],
    23: [3100, 9765],
    12: [3105, 9765],
    25: [3102, 9763],
    89: [3100, 9755],
} as const;
type Move =
    | { pull: keyof typeof LEVER }
    | { door: keyof typeof DOOR; from?: readonly [number, number, number, number] };
/**
 * The moves in order, each with the tile the one before it leaves the bot on: a door's landing, or `null` for beside the
 * lever just pulled. No `from`: the bot already stands on the right side (a walk to a tile next to the wall would open
 * the door itself).
 */
const PUZZLE: [name: string, landed: readonly [number, number] | null, move: Move][] = [
    ['pull-A1', [3116, 9754], { pull: 'A' }],
    ['pull-B1', null, { pull: 'B' }],
    ['door-47', null, { door: 47 }],
    ['pull-D', [3108, 9758], { pull: 'D' }],
    ['door-45', null, { door: 45 }],
    ['door-58-to-H', [3104, 9760], { door: 58 }],
    ['pull-A2', [3102, 9757], { pull: 'A' }],
    ['pull-B2', null, { pull: 'B' }],
    ['door-58-to-R5', null, { door: 58, from: [3102, 9756, 1, 0] }],
    ['door-56', [3102, 9758], { door: 56 }],
    ['door-36', [3099, 9760], { door: 36 }],
    ['pull-E1', [3097, 9763], { pull: 'E' }],
    ['pull-F', null, { pull: 'F' }],
    ['door-23-to-R2', null, { door: 23 }],
    ['door-12-to-E4', [3100, 9765], { door: 12 }],
    ['pull-C', [3105, 9765], { pull: 'C' }],
    ['door-12-to-R2', null, { door: 12 }],
    ['door-23-to-R3', [3104, 9765], { door: 23 }],
    ['pull-E2', [3099, 9765], { pull: 'E' }],
    ['door-23-to-R2b', null, { door: 23 }],
    ['door-25', [3100, 9765], { door: 25 }],
    ['door-58-to-H2', [3102, 9762], { door: 58 }],
    ['door-89', [3102, 9757], { door: 89 }],
];
// Levers E and F are two tiles apart, so the squares beside them are split.
const besideE = all(posX.ge(3097), posZ.ge(9766));
const beside = (l: keyof typeof LEVER) =>
    all(within(LEVER[l][0], LEVER[l][1], 1, 0), ...(l === 'E' ? [besideE] : l === 'F' ? [not(besideE)] : []));
const gateOf = (i: number) => {
    const [, landed] = PUZZLE[i]!;
    if (landed) return { key: landed.join(), at: within(landed[0], landed[1], 0, 0) };
    const before = PUZZLE[i - 1]![2];
    if (!('pull' in before)) throw new Error(`move ${i} needs a landing: the move before it is a door`);
    return { key: before.pull, at: beside(before.pull) };
};
// The lever bits live only on the server, so the chain is the state: a move is next when the one before it just finished
// (the first: the ladder down or the reset climb), or again after it failed at its own gate (a refused click leaves the bot
// where it stood; the levers are unchanged). After an intervening dialog the chain is gone, so a gate no other move shares
// still identifies the move. With no previous run at all (a plan restart in the basement) the lever bits are unknown: no
// move is next and `basement-reset` climbs out and starts the puzzle over, on purpose.
const moves = PUZZLE.map(([name, , move], i) => {
    const { key, at } = gateOf(i);
    const shared = PUZZLE.some((_, k) => k !== i && gateOf(k).key === key);
    const after = i === 0 ? ['ladder-down', 'basement-reset'] : [PUZZLE[i - 1]![0]];
    const next: Cond = v => v.lastDone(...after) || v.lastFailed(name) || (!shared && v.lastDone('dialog'));
    return { name, move, when: all('!Oil can', next, at) };
});

const PROFESSOR = who(/Professor Oddenstein/, [3110, 3367, 4, 2]);
const GARDEN_LADDER = [3116, 9754, 1, 0] as const;
const FOUNTAIN = [3088, 3332, 2, 0] as const;
const MANOR_STAIRS = [3108, 3362, 1, 0] as const;
const closetDoor = { on: [3107, 3367] as const };

export default questSteps(ID, {
    name: 'ernest-the-chicken',
    description:
        'Ernest the Chicken: Veronica, spade/poison/fish food, fountain (gauge), compost (key), closet (tube), lever basement (oil can), Professor Oddenstein.',
    // The quest items and places reached; puzzle marks and lever retries do not count.
    flags: {
        poison: 'Poison',
        poisoned: 'Poisoned fish food',
        key: 'Key',
        basement,
        oil: 'Oil can',
        tube: 'Rubber tube',
        gauge: 'Pressure gauge',
    },
    dialog: true,
    steps: [
        // ---- the end: top floor ----
        talk('oddenstein-ask', PROFESSOR, [allThree, started(ID), floor(2)], {
            ch: ['looking for a guy', 'Change him back'],
            skip: 4,
        }),
        talk('oddenstein-final', PROFESSOR, [allThree, started(ID), floor(2)]),
        stairs('spiral-up', 'Staircase', 'Climb-up', [3104, 3361, 1, 1], [allThree, floor(1)], { on: [3104, 3362] }),
        stairs('stairs-up-final', 'Staircase', 'Walk-up', MANOR_STAIRS, [allThree, floor(0), not(basement)]),
        // ---- oil can: basement ----
        // The oil can room's door opens from the inside under the same lever bits (E down-up, F down): open it by hand,
        // the walker does not.
        open('door-89-out', 'Door', [3097, 9755, 1, 0], [basement, 'Oil can', canRoom], { on: DOOR[89], skip: 4 }),
        up('ladder-up', GARDEN_LADDER, [basement, 'Oil can']),
        get('oil-can', [3094, 9755, 5], ['Oil can'], [basement, '!Oil can', canRoom]),
        ...moves.map(({ name, move, when }) =>
            'pull' in move
                ? op(name, `Lever ${move.pull}`, 'Pull', [...LEVER[move.pull], 1, 0], when, {
                      on: LEVER[move.pull],
                      skip: 4,
                  })
                : op(name, 'Door', 'Open', move.from, when, { on: DOOR[move.door], skip: 4 }),
        ),
        up('basement-reset', GARDEN_LADDER, [basement, '!Oil can', not(any(...moves.map(m => m.when))), not(canRoom)]),
        down(
            'ladder-down',
            [3093, 3363, 1, 0],
            ['Pressure gauge', 'Rubber tube', '!Oil can', floor(0), not(basement), not(closet)],
        ),
        // ---- rubber tube ----
        use('closet-exit', 'Key', 'Door', [3108, 3367, 1, 0], ['Rubber tube', closet], closetDoor),
        get('tube', [3110, 3367, 3], ['Rubber tube'], ['Key', '!Rubber tube', closet]),
        use('closet-enter', 'Key', 'Door', [3107, 3367, 1, 0], ['Key', '!Rubber tube', not(closet)], closetDoor),
        use(
            'compost',
            'Spade',
            'Compost heap',
            [3086, 3358, 2, 0],
            ['Pressure gauge', 'Spade', '!Key', '!Rubber tube'],
        ),
        // ---- pressure gauge ----
        search(
            'fountain-search',
            'Fountain',
            FOUNTAIN,
            ['!Pressure gauge', noItem('Poison', 'Fish food', 'Poisoned fish food'), within(3087, 3334, 6, 0)],
            { expect: 'pressure gauge' },
        ),
        use('fountain-pour', 'Poisoned fish food', 'Fountain', FOUNTAIN, 'Poisoned fish food'),
        mix('combine', 'Poison', 'Fish food', 'Poisoned fish food', ['Poison', 'Fish food']),
        stairs(
            'stairs-down',
            'Staircase',
            'Walk-down',
            [3108, 3366, 1, 1],
            [floor(1), not(allThree), any('Fish food', 'Poisoned fish food')],
        ),
        // ---- fetch: fish food (first floor), poison, spade ----
        get('fish-food', [3108, 3356, 4, 1], ['Fish food'], ['!Fish food', 'Poison', floor(1)]),
        stairs('stairs-up-fish', 'Staircase', 'Walk-up', MANOR_STAIRS, [
            'Poison',
            noItem('Fish food', 'Poisoned fish food', 'Pressure gauge'),
            floor(0),
        ]),
        get(
            'poison',
            [3097, 3366, 3],
            ['Poison'],
            ['Spade', noItem('Poison', 'Fish food', 'Poisoned fish food', 'Pressure gauge')],
        ),
        get(
            'spade',
            [3120, 3359, 3],
            ['Spade'],
            [noItem('Spade', 'Key', 'Rubber tube', 'Pressure gauge'), v => v.quest(ID) !== 'none'],
        ),
        talk('veronica', who(/Veronica/, [3110, 3330, 4, 0]), v => v.quest(ID) === 'none', {
            ch: ['sounds like a quest'],
        }),
    ],
});
