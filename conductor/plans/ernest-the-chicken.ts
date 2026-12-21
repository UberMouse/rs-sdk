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
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    at,
    combine,
    dialog,
    F,
    interactUse,
    ladderDown,
    ladderUp,
    openLoc,
    search,
    stairs,
    talkTo,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { box, has, lvl, near, px, pz, started } from '@conductor/plans/lib/view';
import interact from '@conductor/tasks/interact';
import pickup from '@conductor/tasks/pickup';

const ID = 'haunted';
const inBasement = (v: PlanView) => pz(v) > 9700 && px(v) > 3085 && px(v) < 3125;
const allThree = (v: PlanView) => has(v, 'Pressure gauge') && has(v, 'Oil can') && has(v, 'Rubber tube');
const inCloset = (v: PlanView) => near(v, 3110, 3367, 2, 0);
// The oil can room: where the can lies and where its door opens from.
const inCanRoom = (v: PlanView) => box(v, 3090, 3099, 9753, 9757);

// ---- the lever basement ----
// Lever bits (A..F = 0..5, pulled = down), doors, and the solution found by search over the script's conditions:
//   pull A, B; door 4-7 (to the east hall E4); pull D; door 4-5; door 5-8 (back to the entry hall H); pull A, B again;
//   door 5-8 (to R5), 5-6, 3-6 (to R3); pull E, F; door 2-3, 1-2 (E4); pull C; 1-2 back, 2-3; pull E; 2-3; 2-5; 5-8
//   (H); 8-9 (oil can room).
// Door landings are exact (the door script teleports to the tile on the far side); a pull leaves the bot within one
// tile of the lever. The step that just finished tells apart the visits that would look the same.
interface Spot {
    x: number;
    z: number;
    r: number;
    /** Narrows the square: levers E and F are two tiles apart, so their squares are split. */
    zone?: (x: number, z: number) => boolean;
}
interface Step {
    name: string;
    gate: Spot;
    /** The step that must have just finished (done): the lever bits live only on the server, so the chain is the state. */
    after: string[];
    params: object;
}
const lever = (n: string, x: number, z: number) => ({
    target: 'loc' as const,
    name: `^Lever ${n}$`,
    option: '^Pull$',
    tile: { x, z },
    at: { x, z, level: 0, tolerance: 1 },
});
// No `at`: the bot already stands on the right side (a walk to a tile next to the wall would open the door itself).
const door = (tx: number, tz: number, from?: { x: number; z: number }) => ({
    target: 'loc' as const,
    name: '^Door$',
    option: '^Open$',
    tile: { x: tx, z: tz },
    ...(from ? { at: { ...from, level: 0, tolerance: 1 } } : {}),
});
const LEV = {
    A: [3108, 9745],
    B: [3118, 9752],
    C: [3112, 9760],
    D: [3108, 9767],
    E: [3097, 9767],
    F: [3096, 9765],
} as const;
const sp = (x: number, z: number, r = 0): Spot => ({ x, z, r });
const atLever = (n: keyof typeof LEV): Spot => sp(LEV[n][0], LEV[n][1], 1);
const pull = (n: keyof typeof LEV) => lever(n, LEV[n][0], LEV[n][1]);
const LAND = {
    ladder: [3116, 9754],
    d47N: [3108, 9758],
    d45W: [3104, 9760],
    d58S: [3102, 9757],
    d58N: [3102, 9758],
    d56W: [3099, 9760],
    d36N: [3097, 9763],
    d23E: [3100, 9765],
    d12E: [3105, 9765],
    d12W: [3104, 9765],
    d23W: [3099, 9765],
    d25S: [3102, 9762],
    d89W: [3099, 9755],
} as const;
const L = (k: keyof typeof LAND): Spot => sp(LAND[k][0], LAND[k][1]);
const atExact = (n: 'E' | 'F'): Spot => ({
    ...sp(LEV[n][0], LEV[n][1], 1),
    zone: n === 'E' ? (x, z) => x >= 3097 && z >= 9766 : (x, z) => !(x >= 3097 && z >= 9766),
});
// The first pull starts a fresh attempt: only the ladder down (or the reset climb) leads to it.
const ENTRY = ['ladder-down', 'basement-reset'];
const puzzle: Step[] = [
    { name: 'pull-A1', gate: L('ladder'), after: ENTRY, params: pull('A') },
    { name: 'pull-B1', gate: atLever('A'), after: ['pull-A1'], params: pull('B') },
    { name: 'door-47', gate: atLever('B'), after: ['pull-B1'], params: door(3108, 9758) },
    { name: 'pull-D', gate: L('d47N'), after: ['door-47'], params: pull('D') },
    { name: 'door-45', gate: atLever('D'), after: ['pull-D'], params: door(3105, 9760) },
    { name: 'door-58-to-H', gate: L('d45W'), after: ['door-45'], params: door(3102, 9758) },
    { name: 'pull-A2', gate: L('d58S'), after: ['door-58-to-H'], params: pull('A') },
    { name: 'pull-B2', gate: atLever('A'), after: ['pull-A2'], params: pull('B') },
    {
        name: 'door-58-to-R5',
        gate: atLever('B'),
        after: ['pull-B2'],
        params: door(3102, 9758, { x: 3102, z: 9756 }),
    },
    { name: 'door-56', gate: L('d58N'), after: ['door-58-to-R5'], params: door(3100, 9760) },
    { name: 'door-36', gate: L('d56W'), after: ['door-56'], params: door(3097, 9763) },
    { name: 'pull-E1', gate: L('d36N'), after: ['door-36'], params: pull('E') },
    { name: 'pull-F', gate: atExact('E'), after: ['pull-E1'], params: pull('F') },
    { name: 'door-23-to-R2', gate: atExact('F'), after: ['pull-F'], params: door(3100, 9765) },
    { name: 'door-12-to-E4', gate: L('d23E'), after: ['door-23-to-R2'], params: door(3105, 9765) },
    { name: 'pull-C', gate: L('d12E'), after: ['door-12-to-E4'], params: pull('C') },
    { name: 'door-12-to-R2', gate: atLever('C'), after: ['pull-C'], params: door(3105, 9765) },
    { name: 'door-23-to-R3', gate: L('d12W'), after: ['door-12-to-R2'], params: door(3100, 9765) },
    { name: 'pull-E2', gate: L('d23W'), after: ['door-23-to-R3'], params: pull('E') },
    { name: 'door-23-to-R2b', gate: atExact('E'), after: ['pull-E2'], params: door(3100, 9765) },
    { name: 'door-25', gate: L('d23E'), after: ['door-23-to-R2b'], params: door(3102, 9763) },
    { name: 'door-58-to-H2', gate: L('d25S'), after: ['door-25'], params: door(3102, 9758) },
    { name: 'door-89', gate: L('d58S'), after: ['door-58-to-H2'], params: door(3100, 9755) },
];
// A step holds when the chain says it is next (the previous phase run was done and is one of its `after`), or to retry
// itself after it failed at its own gate (a refused click leaves the bot where it stood; the levers are unchanged). After
// an intervening dialog phase the chain is gone, so a gate no other step shares still identifies the step. With no
// previous run at all (a plan restart in the basement) the lever bits are unknown: no step holds and `basement-reset`
// climbs out and starts the puzzle over, on purpose.
const gateKey = (s: Step) => `${s.gate.x},${s.gate.z},${s.gate.r}`;
const uniqueGate = (s: Step) => puzzle.filter(o => gateKey(o) === gateKey(s)).length === 1;
const holds = (v: PlanView, s: Step) =>
    v.inv('Oil can') === 0 &&
    (v.lastDone(...s.after) || v.lastFailed(s.name) || (v.lastDone('dialog') && uniqueGate(s))) &&
    near(v, s.gate.x, s.gate.z, s.gate.r, 0) &&
    (s.gate.zone?.(px(v), pz(v)) ?? true);
const puzzlePhases = puzzle.map(st =>
    phase(interact, st.params as never, {
        name: st.name,
        when: (v: PlanView) => holds(v, st),
        onFail: 'continue' as const,
        maxFails: 4,
    }),
);

const PROF = { npc: 'Professor Oddenstein', at: at(3110, 3367, 4, 2) };
const GARDEN_LADDER = at(3116, 9754, 1, 0);
const GAUGE = at(3088, 3332, 2, 0);
const MANOR_STAIRS = at(3108, 3362, 1, 0);

export default questPlan(ID, {
    name: 'ernest-the-chicken',
    description:
        'Ernest the Chicken: Veronica, spade/poison/fish food, fountain (gauge), compost (key), closet (tube), lever basement (oil can), Professor Oddenstein.',
    phases: [
        dialog('dialog', v => v.state.dialog.isOpen, { onFail: 'continue' }),
        // ---- the end: top floor ----
        talkTo('oddenstein-ask', PROF, v => allThree(v) && started(v, ID) && lvl(v) === 2, F(4), {
            choices: ['looking for a guy', 'Change him back'],
        }),
        talkTo('oddenstein-final', PROF, v => allThree(v) && started(v, ID) && lvl(v) === 2),
        stairs(
            'spiral-up',
            '^Staircase$',
            '^Climb-up$',
            at(3104, 3361, 1, 1),
            v => allThree(v) && lvl(v) === 1,
            undefined,
            {
                tile: { x: 3104, z: 3362 },
            },
        ),
        stairs(
            'stairs-up-final',
            '^Staircase$',
            '^Walk-up$',
            MANOR_STAIRS,
            v => allThree(v) && lvl(v) === 0 && !inBasement(v),
        ),
        // ---- oil can: basement ----
        // The oil can room's door opens from the inside under the same lever bits (E down-up, F down): open it by hand,
        // the walker does not.
        openLoc(
            'door-89-out',
            '^Door$',
            at(3097, 9755, 1, 0),
            v => inBasement(v) && has(v, 'Oil can') && inCanRoom(v),
            F(4),
            { x: 3100, z: 9755 },
        ),
        ladderUp('ladder-up', GARDEN_LADDER, v => inBasement(v) && has(v, 'Oil can')),
        phase(
            pickup,
            { area: { x: 3094, z: 9755, radius: 5 }, items: [{ item: 'Oil can', count: 1 }] },
            { name: 'oil-can', when: v => inBasement(v) && v.inv('Oil can') === 0 && inCanRoom(v) },
        ),
        ...puzzlePhases,
        ladderUp(
            'basement-reset',
            GARDEN_LADDER,
            v => inBasement(v) && v.inv('Oil can') === 0 && !puzzle.some(s => holds(v, s)) && !inCanRoom(v),
        ),
        ladderDown(
            'ladder-down',
            at(3093, 3363, 1, 0),
            v =>
                has(v, 'Pressure gauge') &&
                has(v, 'Rubber tube') &&
                v.inv('Oil can') === 0 &&
                lvl(v) === 0 &&
                !inBasement(v) &&
                !inCloset(v),
        ),
        // ---- rubber tube ----
        interactUse(
            'closet-exit',
            '^Key$',
            '^Door$',
            at(3108, 3367, 1, 0),
            v => has(v, 'Rubber tube') && inCloset(v),
            undefined,
            { tile: { x: 3107, z: 3367 } },
        ),
        phase(
            pickup,
            { area: { x: 3110, z: 3367, radius: 3 }, items: [{ item: 'Rubber tube', count: 1 }] },
            { name: 'tube', when: v => has(v, 'Key') && v.inv('Rubber tube') === 0 && inCloset(v) },
        ),
        interactUse(
            'closet-enter',
            '^Key$',
            '^Door$',
            at(3107, 3367, 1, 0),
            v => has(v, 'Key') && v.inv('Rubber tube') === 0 && !inCloset(v),
            undefined,
            { tile: { x: 3107, z: 3367 } },
        ),
        interactUse(
            'compost',
            '^Spade$',
            '^Compost heap$',
            at(3086, 3358, 2, 0),
            v => has(v, 'Pressure gauge') && has(v, 'Spade') && v.inv('Key') === 0 && v.inv('Rubber tube') === 0,
        ),
        // ---- pressure gauge ----
        search(
            'fountain-search',
            '^Fountain$',
            undefined,
            GAUGE,
            'pressure gauge',
            v =>
                v.inv('Pressure gauge') === 0 &&
                v.inv('Poison') + v.inv('Fish food') + v.inv('Poisoned fish food') === 0 &&
                near(v, 3087, 3334, 6, 0),
        ),
        interactUse('fountain-pour', '^Poisoned fish food$', '^Fountain$', GAUGE, v => has(v, 'Poisoned fish food')),
        combine(
            'combine',
            { use: '^Poison$', on: '^Fish food$', product: '^Poisoned fish food$' },
            v => has(v, 'Poison') && has(v, 'Fish food'),
        ),
        stairs(
            'stairs-down',
            '^Staircase$',
            '^Walk-down$',
            at(3108, 3366, 1, 1),
            v => lvl(v) === 1 && !allThree(v) && v.inv('Fish food') + v.inv('Poisoned fish food') > 0,
        ),
        // ---- fetch: fish food (first floor), poison, spade ----
        phase(
            pickup,
            { area: { x: 3108, z: 3356, radius: 4, level: 1 }, items: [{ item: 'Fish food', count: 1 }] },
            { name: 'fish-food', when: v => v.inv('Fish food') === 0 && has(v, 'Poison') && lvl(v) === 1 },
        ),
        stairs(
            'stairs-up-fish',
            '^Staircase$',
            '^Walk-up$',
            MANOR_STAIRS,
            v =>
                v.inv('Fish food') === 0 &&
                has(v, 'Poison') &&
                v.inv('Poisoned fish food') === 0 &&
                v.inv('Pressure gauge') === 0 &&
                lvl(v) === 0,
        ),
        phase(
            pickup,
            { area: { x: 3097, z: 3366, radius: 3 }, items: [{ item: 'Poison', count: 1 }] },
            {
                name: 'poison',
                when: v =>
                    v.inv('Poison') + v.inv('Fish food') + v.inv('Poisoned fish food') + v.inv('Pressure gauge') ===
                        0 && has(v, 'Spade'),
            },
        ),
        phase(
            pickup,
            { area: { x: 3120, z: 3359, radius: 3 }, items: [{ item: 'Spade', count: 1 }] },
            {
                name: 'spade',
                when: v =>
                    v.inv('Spade') === 0 &&
                    v.inv('Key') + v.inv('Rubber tube') + v.inv('Pressure gauge') === 0 &&
                    v.quest(ID) !== 'none',
            },
        ),
        talkTo('veronica', { npc: 'Veronica', at: at(3110, 3330, 4, 0) }, v => v.quest(ID) === 'none', undefined, {
            choices: ['sounds like a quest'],
        }),
    ],
    // The quest tab and the quest items and places reached; puzzle marks and lever retries do not count.
    progress: v =>
        progressFlags(v, ID, [
            ['poison', w => has(w, 'Poison')],
            ['poisoned', w => has(w, 'Poisoned fish food')],
            ['key', w => has(w, 'Key')],
            ['basement', inBasement],
            ['oil', w => has(w, 'Oil can')],
            ['tube', w => has(w, 'Rubber tube')],
            ['gauge', w => has(w, 'Pressure gauge')],
        ]),
});
