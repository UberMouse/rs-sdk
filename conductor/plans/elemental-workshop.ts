// Elemental Workshop (server/content/scripts/quests/quest_elemental_workshop, quest id elemental_workshop), start to done.
// Verified from the server scripts: bookcase (2716,3481) gives the Battered book; reading it starts the quest; a knife
// (or any slash weapon) on the book cuts out the Battered key; the key on the Odd looking wall (2709/2710,3495) in the
// Seers' smithy opens it; the Staircase (2710,3497) leads down to the workshop (2716,9888) on the same level.
// Ore first: the Pile of Rock (Mine) spawns an Earth elemental that drops Elemental ore when killed.
// Then the prep, in script order: Crate (2717,9894) gives a stone bowl; Water Valve (2726,9908) then Water Valve
// (2713,9908) then Lever (2722,9906) start the water wheel; Fix a Bellows (leather, needle, thread, Crafting 20); Lever
// (2734,9887) pumps the bellows; the bowl on the Lava trough then on the Furnace lights it; the ore and 4 coal on the
// Furnace make Elemental metal; the bar on the Workbench (hammer, the book, Smithing 20) makes the shield and ends it.
// Puzzle state is a varp (elemental_workshop_bits) the server never transmits, so the prep reads it from the game
// messages (50 deep), which the prep phases alone produce (the ore is held first, so the fight cannot push them out).
// A resumed run, with the messages gone, converges by probing: a valve answers "locked off" while the water runs, the
// bellows "already look fixed", a lever pull flips the air and says which way, the furnace "cold" or "needs to be hotter".
// Needs: Mining/Smithing/Crafting 20, combat ~50, a pickaxe, sharks, swordfish or lobsters (kit, fetched from the bank); checked at the
// start: a hammer, a needle, thread, 4 coal (plan `ew-prep` buys and mines them). The key is cut with any slash weapon in the pack: a
// knife, a bronze sword, or the wielded scimitar, taken off for the cut and worn again at once (`unwield`, `rewield`). Leather comes
// from the Boxes at (2724,9894).
import { PICKAXE } from '@conductor/lib/intents';
import type { PlanView } from '@conductor/lib/plan';
import {
    all,
    any,
    begun,
    eat,
    type Cond,
    type If,
    fight,
    finished,
    held,
    inCombat,
    inv,
    item,
    mix,
    not,
    op,
    posX,
    posZ,
    questSteps,
    ran,
    search,
    stage,
    stairs,
    tally,
    task,
    total,
    use,
    wear,
} from '@conductor/plans/lib/quest-steps';
import { idCount } from '@conductor/plans/lib/view';
import itemsTask from '@conductor/tasks/items';
import pickup from '@conductor/tasks/pickup';

const ID = 'elemental_workshop';
const BOWL_EMPTY = 2888;
const BOWL_FULL = 2889;

export const inWorkshop = all(posZ.gt(9000), posX.lt(2760));

interface Puzzle {
    turns: number;
    water: boolean;
    air: boolean;
    lit: boolean;
    /** The bellows are mended, or known not to be (null: not asked yet). */
    fixed: boolean | null;
}
// The puzzle as the messages of this session tell it (oldest first).
function puzzle(v: PlanView): Puzzle {
    const p: Puzzle = { turns: 0, water: false, air: false, lit: false, fixed: null };
    for (const m of v.state.gameMessages) {
        const t = m.text;
        if (/you turn the handle/i.test(t)) p.turns++;
        else if (/flow gates resetting/i.test(t)) p.turns = 0;
        else if (/valve seems locked off/i.test(t)) p.water = true;
        else if (/stitch the leather|already look fixed/i.test(t)) p.fixed = true;
        else if (/need a piece of leather, some thread and a needle/i.test(t)) p.fixed = false;
        else if (/water wheel starting up/i.test(t)) {
            p.water = true;
            p.turns = 0;
        } else if (/water wheel coming to a standstill/i.test(t)) {
            p.water = false;
            p.air = false;
        } else if (/bellows pump air down/i.test(t)) p.air = true;
        else if (/bellows stop pumping/i.test(t)) p.air = false;
        else if (/furnace bursts in to life|little difference to the furnace/i.test(t)) p.lit = true;
        else if (/furnace needs to be hotter/i.test(t)) p.air = false;
        else if (/furnace is cold/i.test(t)) p.lit = false;
    }
    return p;
}
const told =
    (f: (p: Puzzle) => boolean): Cond =>
    v =>
        f(puzzle(v));

const ore = inv('Elemental ore');
const bar = inv('Elemental metal');
const full = tally(v => idCount(v, BOWL_FULL));
const bowls = total(
    tally(v => idCount(v, BOWL_EMPTY)),
    full,
);
const FOOD = '^(Shark|Swordfish|Lobster)$';
const food = inv(/^(Shark|Swordfish|Lobster)$/);
// What cuts the book: a knife, a bronze sword, or any scimitar in the pack (the account wields one).
const SLASH = /^(Knife|Bronze sword|\w+ scimitar)$/;
const WEAPON_SLOT = 3;
const wielding: Cond = v => v.state.equipment.some(i => i.slot === WEAPON_SLOT);
const FURNACE = [2724, 9876, 2] as const;

// A puzzle loc on its tile (x, z), worked from within 2 of it.
const puzzleLoc = (
    name: string,
    loc: string,
    option: string,
    x: number,
    z: number,
    expect: string,
    when: If,
    skip?: number,
) => op(name, loc, option, [x, z, 2], when, { on: [x, z], expect, ...(skip ? { skip } : {}) });

export default questSteps(ID, {
    name: 'elemental-workshop',
    spells: true,
    description:
        'Elemental Workshop: book, key, odd wall, stairs, ore from the rock elemental, bowl, valves, lever, bellows, lava, furnace, shield.',
    // Start-only: the key cut, the tools, the coal. A run resumed past the key has used the knife; later needs are met by the
    // phases' own failures (a missing tool ends its phase).
    needs: [
        { item: 'Hammer' },
        { item: 'Needle' },
        { item: 'Thread' },
        { item: 'Coal', count: 4 },
        { item: SLASH, label: 'a knife, bronze sword or scimitar' },
    ],
    // The pickaxe mines the Pile of Rock; the sharks or swordfish are the workshop's food (its elementals hit through HP 50).
    kit: [{ item: PICKAXE }, { item: /^(shark|swordfish)$/i, label: 'Shark or Swordfish', count: 8 }],
    needsUnless: any(finished(ID), inWorkshop, 'Battered key', 'Elemental metal'),
    fails: { max: 4 },
    // The quest tab, the workshop and the quest items made; puzzle turns and retries do not count.
    flags: { workshop: inWorkshop, ore: ore.some, bar: bar.some, bowl: bowls.some },
    steps: [
        // The scimitar comes off for the cut (`unwield`, below) and goes back on here, first of all, before any fight.
        wear('rewield', ['^\\w+ scimitar$'], [held(/^\w+ scimitar$/), not(wielding), any('Battered key', inWorkshop)], {
            max: 3,
            // only the scimitar `unwield` took off, when there was one
            optionalItems: ['\\w+ scimitar'],
        }),
        stage(
            not(finished(ID)),
            stage(
                inWorkshop,
                // Workshop elementals are aggressive: whatever attacks is fought first.
                fight('defend', 'elemental', [2715, 9895, 30], [inCombat, v => v.hp.current > 0, food.some], {
                    p: {
                        food: ['Shark', 'Swordfish', 'Lobster'],
                        maxLevelGap: 25,
                        skill: 'Strength',
                        allowMaxed: true,
                    },
                    until: not(inCombat),
                    skip: 10,
                }),
                // --- the finish: bar to shield ---
                use('shield', 'Elemental metal', 'Workbench', [2717, 9888, 2], bar.some, {
                    max: 3,
                    expect: 'you make an elemental shield',
                }),
                stage(
                    [ore.some, bar.none],
                    use(
                        'smelt',
                        'Elemental ore',
                        'Furnace',
                        FURNACE,
                        told(p => p.water && p.air && p.lit),
                        {
                            expect: 'retrieve a bar of elemental metal|needs to be hotter|furnace is cold|four heaps',
                        },
                    ),
                    use('light', { id: BOWL_FULL }, 'Furnace', FURNACE, full.some, {
                        expect: 'bursts in to life|little difference',
                    }),
                    use(
                        'fill',
                        { id: BOWL_EMPTY },
                        'Lava trough',
                        [2714, 9873, 2],
                        [told(p => p.water && p.air && !p.lit), v => idCount(v, BOWL_EMPTY) > 0],
                        { expect: 'fill the bowl with hot lava' },
                    ),
                    puzzleLoc(
                        'air-lever',
                        'Lever',
                        'Pull',
                        2734,
                        9887,
                        'bellows pump air down|nothing happens|bellows stop',
                        v => {
                            const p = puzzle(v);
                            // The mended message can scroll out of the window: no leather left after a bellows run also says they are mended.
                            const mended =
                                p.fixed === true ||
                                (p.fixed === null && v.inv('Leather') === 0 && v.runs('bellows') > 0);
                            return p.water && !p.air && mended;
                        },
                        // A pulled lever has no option for 3 ticks: the next try finds it reset.
                        6,
                    ),
                    // With leather it mends them; without, once, it asks whether a resumed run already did.
                    puzzleLoc(
                        'bellows',
                        'Bellows',
                        'Fix',
                        2734,
                        9882,
                        'stitch the leather|already look fixed|need a piece of leather',
                        [
                            told(p => p.water && p.fixed !== true),
                            any(['Leather', 'Needle', 'Thread'], ran('bellows').none),
                        ],
                    ),
                    stage(
                        [bowls.some, told(p => !p.water)],
                        puzzleLoc(
                            'water-lever',
                            'Lever',
                            'Pull',
                            2722,
                            9906,
                            'water wheel starting up|flow gates resetting',
                            told(p => p.turns >= 2),
                            6,
                        ),
                        puzzleLoc(
                            'valve-left',
                            'Water Valve',
                            'Turn',
                            2713,
                            9908,
                            'you turn the handle|locked off',
                            told(p => p.turns === 1),
                        ),
                        puzzleLoc(
                            'valve-right',
                            'Water Valve',
                            'Turn',
                            2726,
                            9908,
                            'you turn the handle|locked off',
                            told(p => p.turns === 0),
                        ),
                    ),
                    eat('make-room', FOOD, [v => v.free < 2, food.gt(6)], { skip: 6 }),
                    search('leather', 'Boxes', [2724, 9894, 2], ['!Leather', ran('leather').none], {
                        on: [2724, 9894],
                        skip: 3,
                    }),
                    search('bowl', 'Crate', [2717, 9894, 2], bowls.none, { on: [2717, 9894] }),
                ),
                // --- the ore: mine the rock, kill the elemental it calls, take the ore ---
                stage(
                    [ore.none, bar.none],
                    // taken from under the next elemental: one attacks as soon as the last is dead
                    task(
                        'take-ore',
                        pickup,
                        {
                            area: { x: 2703, z: 9905, radius: 14 },
                            items: [{ item: 'Elemental ore', count: 1 }],
                            maxWaitTicks: 50,
                            ignoreAttackers: true,
                        },
                        [v => v.state.groundItems.some(g => /^elemental ore$/i.test(g.name))],
                        { skip: 10 },
                    ),
                    fight(
                        'fight',
                        'Earth elemental',
                        [2703, 9905, 14],
                        [inCombat, v => v.state.nearbyNpcs.some(n => /^earth elemental$/i.test(n.name))],
                        {
                            p: {
                                food: ['Shark', 'Swordfish', 'Lobster'],
                                loot: ['Elemental ore'],
                                maxLevelGap: 25,
                                respawnWaitTicks: 40,
                            },
                            until: ore.some,
                        },
                    ),
                    op('rock', 'Pile of Rock', 'Mine', [2706, 9903, 2], {
                        skip: 8,
                        expect: 'Ge.roff my rock|earth elemental',
                    }),
                ),
            ),
            // --- down into the workshop (stairs first: it fails until the wall is open, and the wall phase follows) ---
            stage(
                not(inWorkshop),
                stairs('stairs', 'Staircase', 'Climb-down', [2710, 3498], 'Battered key', {
                    skip: 6,
                    on: [2710, 3497],
                }),
                use('wall', 'Battered key', 'Odd looking wall', [2710, 3494], 'Battered key', {
                    skip: 6,
                    expect: 'wall|door|open',
                }),
                stage(
                    '!Battered key',
                    // The blade must be in the pack: a wielded one cannot be used on the book.
                    mix('cut', SLASH, 'Battered book', 'Battered key', ['Battered book', held(SLASH), begun(ID)], {
                        max: 3,
                    }),
                    // the weapon comes off into the pack and the cut adds the key: short of two slots (the teleport runes
                    // held), it eats fish first
                    eat('cut-room', FOOD, [
                        v => v.free < 2,
                        food.some,
                        'Battered book',
                        not(held(SLASH)),
                        wielding,
                        begun(ID),
                    ]),
                    task(
                        'unwield',
                        itemsTask,
                        { unequip: ['weapon'] },
                        ['Battered book', not(held(SLASH)), wielding, begun(ID)],
                        {
                            skip: 2,
                        },
                    ),
                    item('read', 'Battered book', 'Read', ['Battered book', v => v.quest(ID) === 'none'], { max: 3 }),
                    search('bookcase', 'Bookcase', [2714, 3481], '!Battered book', { on: [2716, 3481], max: 3 }),
                ),
            ),
        ),
    ],
});
