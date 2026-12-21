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
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    at,
    dialog,
    interactUse,
    ladderDown,
    ladderUp,
    locOp,
    stairs,
    talkTo,
    tile,
} from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { dialogOpen, hasId, lvl, px, pz, ran, started as questStarted } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import pickup from '@conductor/tasks/pickup';

const ID = 'cog';
const WHITE = 20;
const BLACK = 21;
const BLUE = 22;
const RED = 23;
const POISON = 24;
const holdsCog = (v: PlanView) => [WHITE, BLACK, BLUE, RED].some(id => hasId(v, id));
const below = (v: PlanView) => pz(v) > 9000;
const placed = (v: PlanView, c: string) => ran(v, `place-${c}`);
const allPlaced = (v: PlanView) => placed(v, 'red') && placed(v, 'black') && placed(v, 'white') && placed(v, 'blue');
/** The cog still to fetch: red, black, white, blue in that order. */
const next = (v: PlanView) =>
    !placed(v, 'red')
        ? 'red'
        : !placed(v, 'black')
          ? 'black'
          : !placed(v, 'white')
            ? 'white'
            : !placed(v, 'blue')
              ? 'blue'
              : 'none';
const started = (v: PlanView) => questStarted(v, ID);
/** Wanting a cog from the ground: started, empty-handed, not all placed. */
const fetching = (v: PlanView, c: string) => started(v) && !holdsCog(v) && next(v) === c;
const R = { onFail: 'continue', maxFails: 6 } as const;
const kojo = { npc: '^Brother Kojo$', at: at(2569, 3249, 3) };

/** Use the cog `id` on the spindle at `on`, from within 2 tiles of (x, z + 1). */
const spindle = (
    name: string,
    id: number,
    on: { x: number; z: number; level: number },
    when: (v: PlanView) => boolean,
) => interactUse(name, { id }, '^Clock spindle$', at(on.x, on.z + 1, 2, on.level), when, R, { tile: on });
const grab = (x: number, z: number) => ({ area: { x, z, radius: 2 }, items: [{ item: 'Cog', count: 1 }] });

export default questPlan(ID, {
    name: 'clock-tower',
    description:
        'Clock Tower: Kojo, red/black/white (rat poison on the trough)/blue (surface ladder 2621,3261, secret wall) cogs from the dungeon to their spindles, Kojo.',
    // The quest tab and the cogs already placed: fetching and climbing cycles do not count.
    progress: v => [v.quest(ID), ...['red', 'black', 'blue', 'white'].filter(c => placed(v, c))].join('|'),
    phases: [
        phase(
            combat,
            {
                target: '.',
                skill: 'Strength',
                allowMaxed: true,
                targetRange: 'visible',
                area: { x: 2580, z: 9640, radius: 40 },
                food: ['Swordfish'],
                maxLevelGap: 30,
            },
            {
                name: 'fight',
                when: v =>
                    !!v.state.player?.combat.inCombat || (v.last?.status === 'failed' && v.last.code === 'attacked'),
                until: v =>
                    !v.state.player?.combat.inCombat && v.last?.phase !== 'get-red' && v.last?.phase !== 'get-black',
                onFail: 'continue',
                maxFails: 6,
            },
        ),
        dialog('dialog', v => dialogOpen(v), { onFail: 'continue' }),
        talkTo('finish', kojo, v => allPlaced(v) && !below(v) && lvl(v) === 0, { maxFails: 3 }),
        // Place the cogs.
        spindle('place-red', RED, { x: 2568, z: 3243, level: 0 }, v => hasId(v, RED) && !below(v) && lvl(v) === 0),
        spindle('place-black', BLACK, { x: 2570, z: 9642, level: 0 }, v => hasId(v, BLACK) && below(v)),
        spindle('place-blue', BLUE, { x: 2569, z: 3240, level: 1 }, v => hasId(v, BLUE) && !below(v) && lvl(v) === 1),
        spindle(
            'place-white',
            WHITE,
            { x: 2567, z: 3241, level: 2 },
            v => hasId(v, WHITE) && !below(v) && lvl(v) === 2,
        ),
        // Up the tower with white (level 2) or blue (level 1).
        stairs(
            'up0',
            '^Staircase$',
            '^Climb-up$',
            at(2572, 3242, 2),
            v => !below(v) && lvl(v) === 0 && (hasId(v, WHITE) || hasId(v, BLUE)),
            R,
        ),
        stairs(
            'up',
            '^Staircase$',
            '^Climb-up$',
            undefined,
            v => !below(v) && lvl(v) > 0 && hasId(v, WHITE) && lvl(v) < 2,
            R,
        ),
        // Down the tower empty-handed (after a placement upstairs).
        stairs(
            'down-stairs',
            '^Staircase$',
            '^Climb-down$',
            undefined,
            v => !below(v) && lvl(v) > 0 && !holdsCog(v),
            R,
        ),
        // Out of the dungeon with a cog: blue by the east ladder, the others by the tower ladder.
        // The secret wall closes behind the player: push it again from inside the cell.
        locOp(
            'repush',
            '^Wall$',
            '^Push$',
            at(2574, 9631),
            v => hasId(v, BLUE) && below(v) && px(v) <= 2575 && pz(v) >= 9630 && pz(v) <= 9634 && !ran(v, 'repush'),
            R,
            { tile: tile(2575, 9631) },
        ),
        ladderUp('leave-blue', at(2620, 9661, 2), v => hasId(v, BLUE) && below(v), R, { tile: tile(2621, 9661) }),
        // Back out of the white cog's room through the same gate (it opens from either side once the rats are dead).
        locOp(
            'regate',
            '^Gate$',
            '^Go-through$',
            at(2578, 9656),
            v => hasId(v, WHITE) && below(v) && px(v) < 2579 && pz(v) >= 9650 && !ran(v, 'regate'),
            R,
            { tile: tile(2579, 9656) },
        ),
        ladderUp('leave', at(2566, 9643, 2), v => (hasId(v, RED) || hasId(v, WHITE)) && below(v), R, {
            tile: tile(2566, 9642),
        }),
        // Black.
        phase(pickup, grab(2613, 9639), { name: 'get-black', when: v => fetching(v, 'black') && below(v), ...R }),
        // Red.
        phase(pickup, grab(2583, 9613), { name: 'get-red', when: v => fetching(v, 'red') && below(v), ...R }),
        // Blue: ladder down at (2621,3261), push the secret wall, take the cog.
        phase(pickup, grab(2574, 9633), {
            name: 'get-blue',
            when: v => fetching(v, 'blue') && below(v) && ran(v, 'push'),
            ...R,
        }),
        locOp(
            'push',
            '^Wall$',
            '^Push$',
            at(2576, 9631),
            v => fetching(v, 'blue') && below(v) && ran(v, 'enter-c') && !ran(v, 'push'),
            R,
            { tile: tile(2575, 9631) },
        ),
        ladderDown(
            'enter-c',
            at(2621, 3262, 2),
            v => fetching(v, 'blue') && !below(v) && lvl(v) === 0 && v.runs('enter-c') < 3,
            R,
            { tile: tile(2621, 3261) },
        ),
        // White: poison, lever, trough, then the cog.
        locOp(
            'gate',
            '^Gate$',
            '^Go-through$',
            at(2580, 9656),
            v => fetching(v, 'white') && below(v) && ran(v, 'trough') && !ran(v, 'gate'),
            R,
            { tile: tile(2579, 9656) },
        ),
        phase(pickup, grab(2577, 9655), {
            name: 'get-white',
            when: v => fetching(v, 'white') && below(v) && ran(v, 'trough'),
            ...R,
        }),
        interactUse(
            'trough',
            { id: POISON },
            '^Food trough$',
            at(2585, 9654, 2),
            v => fetching(v, 'white') && hasId(v, POISON) && ran(v, 'lever') && !ran(v, 'trough'),
            R,
        ),
        locOp(
            'lever',
            '^Lever$',
            '^Pull$',
            at(2591, 9660),
            v => fetching(v, 'white') && hasId(v, POISON) && !ran(v, 'lever'),
            R,
            { tile: tile(2591, 9661) },
        ),
        phase(
            pickup,
            { area: { x: 2564, z: 9662, radius: 2 }, items: [{ item: 'Rat poison', count: 1 }] },
            {
                name: 'get-poison',
                when: v => fetching(v, 'white') && below(v) && !hasId(v, POISON) && !ran(v, 'trough'),
                ...R,
            },
        ),
        // Into the dungeon by the tower ladder (red, black, white).
        ladderDown(
            'down',
            at(2569, 3242, 2),
            v => started(v) && !holdsCog(v) && !below(v) && lvl(v) === 0 && next(v) !== 'blue' && next(v) !== 'none',
            R,
            { tile: tile(2566, 3242) },
        ),
        talkTo('start', kojo, v => v.quest(ID) === 'none', { maxFails: 3 }, { choices: ['OK old monk'] }),
    ],
});
