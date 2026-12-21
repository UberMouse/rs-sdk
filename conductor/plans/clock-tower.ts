// Clock Tower (server scripts: quests/quest_cog/scripts/{quest_cog,locs/*,objs/cogs}.rs2; varp cogquest 0..5, bits in cog_bits).
// Brother Kojo (2569,3249) starts it. Four cogs, one carried at a time, each to its own spindle in the tower:
//   red   (obj 23, dungeon (2583,9613))  -> ground floor spindle (2568,3243)
//   black (obj 21, dungeon (2613,9639))  -> basement spindle (2570,9642); hot: picked up only with ice gloves worn
//   white (obj 20, dungeon (2577,9655))  -> level 2 spindle (2567,3241); behind the rat gate (2579,9656): pull the lever
//         (2591,9661) (opens the cage gate (2595,9657)), rat poison (2564,9662) used on the Food trough (2586,9654) kills the rats
//         and lets the gate open from inside
//   blue  (obj 22, dungeon (2574,9633))  -> level 1 spindle (2569,3240); the cog sits in a railing cell the main dungeon does
//         not reach. Its region (the corridor x 2580 and the cell) is entered by the surface ladder (2621,3261) down to
//         (2621,9661); the secret "Wall" (2575,9631) is pushed from the corridor side (2576,9631); leave by the same ladder.
// The tower ladder (2566,3242) goes down to the main dungeon (2566,9643). Stairs (2572,3240): Staircase Climb-up / Climb-down.
// Start save: lib:clock-tower-start (ice gloves worn, 8 swordfish).
import type { PlanView } from '@conductor/lib/plan';
import {
    all,
    any,
    begun,
    type Cond,
    cont,
    dialogOpen,
    down,
    fight,
    floor,
    get,
    type If,
    not,
    op,
    posX,
    posZ,
    questSteps,
    ran,
    stage,
    stairs,
    started,
    tally,
    talk,
    up,
    use,
    who,
} from '@conductor/plans/lib/quest-steps';
import { hasId, lvl } from '@conductor/plans/lib/view';

const ID = 'cog';
const WHITE = 20;
const BLACK = 21;
const BLUE = 22;
const RED = 23;
const POISON = 24;
const id =
    (n: number): Cond =>
    v =>
        hasId(v, n);
const holdsCog: Cond = v => [WHITE, BLACK, BLUE, RED].some(n => hasId(v, n));
const below = posZ.gt(9000);
const surface = not(below);
const floorN = tally(lvl);
const placed = (c: string) => ran(`place-${c}`).some;
const COGS = ['red', 'black', 'white', 'blue'];
const allPlaced = all(...COGS.map(placed));
/** The cog still to fetch: red, black, white, blue in that order. */
const next = (v: PlanView) => COGS.find(c => !placed(c)(v)) ?? 'none';
/** Wanting a cog from the ground: started, empty-handed, not all placed. */
const fetching = (c: string) => all(started(ID), not(holdsCog), v => next(v) === c);
const kojo = who('Brother Kojo', [2569, 3249, 3]);

/** Use the cog `cog` on the spindle at `on`, from within 2 tiles of (x, z + 1). */
const spindle = (name: string, cog: number, on: { x: number; z: number; level: number }, when: If) =>
    use(name, { id: cog }, 'Clock spindle', [on.x, on.z + 1, 2, on.level], when, { on });
const grab = (name: string, x: number, z: number, when: Cond) =>
    get(name, [x, z, 2], [{ item: 'Cog', count: 1 }], [when, below]);

export default questSteps(ID, {
    name: 'clock-tower',
    description:
        'Clock Tower: Kojo, red/black/white (rat poison on the trough)/blue (surface ladder 2621,3261, secret wall) cogs from the dungeon to their spindles, Kojo.',
    fails: { skip: 6 },
    // The quest tab and the cogs already placed: fetching and climbing cycles do not count.
    progress: v => [v.quest(ID), ...['red', 'black', 'blue', 'white'].filter(c => placed(c)(v))].join('|'),
    steps: [
        fight(
            'fight',
            '.',
            [2580, 9640, 40],
            v => !!v.state.player?.combat.inCombat || (v.last?.status === 'failed' && v.last.code === 'attacked'),
            {
                p: {
                    skill: 'Strength',
                    allowMaxed: true,
                    targetRange: 'visible',
                    food: ['Swordfish'],
                    maxLevelGap: 30,
                },
                until: v =>
                    !v.state.player?.combat.inCombat && v.last?.phase !== 'get-red' && v.last?.phase !== 'get-black',
            },
        ),
        cont('dialog', dialogOpen, { skip: true }),
        talk('finish', kojo, [allPlaced, surface, floor(0)], { max: 3 }),
        // Place the cogs.
        spindle('place-red', RED, { x: 2568, z: 3243, level: 0 }, [id(RED), surface, floor(0)]),
        spindle('place-black', BLACK, { x: 2570, z: 9642, level: 0 }, [id(BLACK), below]),
        stage(
            surface,
            spindle('place-blue', BLUE, { x: 2569, z: 3240, level: 1 }, [id(BLUE), floor(1)]),
            spindle('place-white', WHITE, { x: 2567, z: 3241, level: 2 }, [id(WHITE), floor(2)]),
            // Up the tower with white (level 2) or blue (level 1).
            stairs('up0', 'Staircase', 'Climb-up', [2572, 3242, 2], [floor(0), any(id(WHITE), id(BLUE))]),
            stairs('up', 'Staircase', 'Climb-up', undefined, [floorN.gt(0), id(WHITE), floorN.lt(2)]),
            // Down the tower empty-handed (after a placement upstairs).
            stairs('down-stairs', 'Staircase', 'Climb-down', undefined, [floorN.gt(0), not(holdsCog)]),
        ),
        // Out of the dungeon with a cog: blue by the east ladder, the others by the tower ladder.
        // The secret wall closes behind the player: push it again from inside the cell.
        op(
            'repush',
            'Wall',
            'Push',
            [2574, 9631],
            [id(BLUE), below, posX.le(2575), posZ.ge(9630), posZ.le(9634), ran('repush').none],
            { on: [2575, 9631] },
        ),
        up('leave-blue', [2620, 9661, 2], [id(BLUE), below], { on: [2621, 9661] }),
        // Back out of the white cog's room through the same gate (it opens from either side once the rats are dead).
        op(
            'regate',
            'Gate',
            'Go-through',
            [2578, 9656],
            [id(WHITE), below, posX.lt(2579), posZ.ge(9650), ran('regate').none],
            {
                on: [2579, 9656],
            },
        ),
        up('leave', [2566, 9643, 2], [any(id(RED), id(WHITE)), below], { on: [2566, 9642] }),
        // Black.
        grab('get-black', 2613, 9639, fetching('black')),
        // Red.
        grab('get-red', 2583, 9613, fetching('red')),
        // Blue: ladder down at (2621,3261), push the secret wall, take the cog.
        stage(
            fetching('blue'),
            grab('get-blue', 2574, 9633, ran('push').some),
            op('push', 'Wall', 'Push', [2576, 9631], [below, ran('enter-c').some, ran('push').none], {
                on: [2575, 9631],
            }),
            down('enter-c', [2621, 3262, 2], [surface, floor(0), ran('enter-c').lt(3)], { on: [2621, 3261] }),
        ),
        // White: poison, lever, trough, then the cog.
        stage(
            fetching('white'),
            op('gate', 'Gate', 'Go-through', [2580, 9656], [below, ran('trough').some, ran('gate').none], {
                on: [2579, 9656],
            }),
            grab('get-white', 2577, 9655, ran('trough').some),
            use(
                'trough',
                { id: POISON },
                'Food trough',
                [2585, 9654, 2],
                [id(POISON), ran('lever').some, ran('trough').none],
            ),
            op('lever', 'Lever', 'Pull', [2591, 9660], [id(POISON), ran('lever').none], { on: [2591, 9661] }),
            get(
                'get-poison',
                [2564, 9662, 2],
                [{ item: 'Rat poison', count: 1 }],
                [below, not(id(POISON)), ran('trough').none],
            ),
        ),
        // Into the dungeon by the tower ladder (red, black, white).
        down(
            'down',
            [2569, 3242, 2],
            [started(ID), not(holdsCog), surface, floor(0), v => next(v) !== 'blue' && next(v) !== 'none'],
            { on: [2566, 3242] },
        ),
        talk('start', kojo, not(begun(ID)), { max: 3, ch: ['OK old monk'] }),
    ],
});
