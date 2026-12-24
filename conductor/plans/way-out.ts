// From a place no walk leaves (plans/lib/way-out.ts) to where walks start: Edgeville, Port Sarim, Ardougne or Zanaris' ladder. The
// `way-out` prep of every Iron Man leg, whose `until` ends it: a leg that goes on from an island is not brought off it.
import { definePlan, phase } from '@conductor/lib/plan';
import { FARE_DEAD_END, fareHome } from '@conductor/plans/lib/karamja';
import { at, dialog, itemOp, locOp, talkTo, tile, walk } from '@conductor/plans/lib/phases';
import { box, dialogOpen, near, onKaramja } from '@conductor/plans/lib/view';
import { DEAD_ENDS, DECKS, onDeck, stranded, type Stranded } from '@conductor/plans/lib/way-out';
import type { PlanView } from '@conductor/lib/plan';
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import { foodHeal } from '@conductor/lib/food';
import { canTeleport } from '@conductor/plans/lib/out-of-dungeon';
import prayer from '@conductor/tasks/prayer';
import teleport from '@conductor/tasks/teleport';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';

const not = (c: (v: PlanView) => boolean) => (v: PlanView) => !c(v);
const from = (place: Stranded) => (v: PlanView) => stranded(v) === place;
const west = from('west-ardougne');
const trolls = from('trolls');
/**
 * What takes the bot out of `place` ends the moment it stands outside: a walk may have opened the door already, and the
 * walk back to the door's stand and a second Open would put the bot in again (the Fight Arena's guard, straight to the ring).
 */
const leaving = (place: Stranded) => ({ onFail: 'retry', maxFails: 3, until: not(from(place)) }) as const;

/** The west end of the corridor, inside the door. */
const atBlockDoor = (v: PlanView) => box(v, 2585, 2592, 3139, 3141, 0);
/** Below it (z under 9695) is the plague house's basement, whose way out is the stairs. */
const SEWER = 9695;

const MISSILES = 'Protect from Missiles' as const;
const MELEE = 'Protect from Melee' as const;
const isOn = (name: string) => (v: PlanView) => prayerActive(v.state, prayerIndex(name)!);
const missilesOn = isOn(MISSILES);
const meleeOn = isOn(MELEE);
/** The Stronghold and its valley, up to the cave behind the ridge of Thrower Trolls. */
const ridge = (v: PlanView) => trolls(v) && (v.z > 10_040 || (v.z > 3653 && v.z < 4000));
const points = (v: PlanView) => v.state.prayers?.prayerPoints ?? 0;
/**
 * Prayer points for the ridge: the flicked walk over it took 2 in each of 10 crossings, and the clicks, the climb and the wait
 * after it, which flick nothing, may take as many again. Once it is on, what the walk to the throwers takes is not asked again. Among
 * them any point is worth it: a login leaves the prayer off, and there is no safer place to wait for more.
 */
const RIDGE_POINTS = 8;
const RIDGE_POINTS_ON = 5;
const canPray = (v: PlanView) =>
    v.level('Prayer') >= 40 && points(v) >= (amongThrowers(v) ? 1 : missilesOn(v) ? RIDGE_POINTS_ON : RIDGE_POINTS);
/** Hitpoints for the ridge without the prayer, the pack's food among them: 16 crossings to the lane's rest cost 44 to 72. */
const BARE_HP = 95;
const CROSSING = 77;
const heals = (v: PlanView) =>
    v.state.inventory.reduce((n, i) => n + foodHeal(i.name) * i.count, v.state.player?.hp ?? 0);
/**
 * Where the teleport comes first: no way on foot, or one past what hits (the trolls, the Wilderness at level 32 behind the
 * Entrana dungeon's door, the fire giants by the falls' key doors, Karamja's jungle and the demons under it). Elsewhere the way
 * is short and safe, and the runes are kept. In the Wilderness the teleport task does not cast.
 */
const TELEPORT_FIRST = [
    ...DEAD_ENDS,
    'trolls',
    'entrana-dungeon',
    'falls',
    'karamja',
] as const satisfies readonly Stranded[];
const closed = (v: PlanView) => TELEPORT_FIRST.some(place => from(place)(v));
/** The runs of the cast before the way on foot is taken with its runes in the pack: a refused one took none. */
const CASTS = 3;
/** Among the throwers a refused cast is made again only past them: standing there for it costs more than going on. */
const byTeleport = (v: PlanView) =>
    canTeleport(v) &&
    v.level('Magic') >= 37 &&
    v.runs('teleport-out') < CASTS &&
    !(v.lastFailed('teleport-out') && trolls(v) && amongThrowers(v));
/** On the ridge side of its rocks or past them, down to the pass: on costs no more than back. */
const amongThrowers = (v: PlanView) => box(v, 2884, 2944, 3683, 3712, 0) || pastRocks(v);
/**
 * Past the rocks at (2910,3687): the lane down to the pass's cave, and the band north and east around the ridge, which comes to
 * the lane without a climb and from any of its tiles sooner than back over the rocks.
 */
const pastRocks = (v: PlanView) =>
    box(v, 2903, 2944, 3643, 3682, 0) ||
    box(v, 2911, 2944, 3683, 3712, 0) ||
    box(v, 2908, 2910, 3691, 3712, 0) ||
    box(v, 2905, 2907, 3695, 3698, 0) ||
    box(v, 2902, 2907, 3699, 3699, 0) ||
    box(v, 2899, 2907, 3700, 3700, 0) ||
    box(v, 2884, 2907, 3701, 3712, 0);
/**
 * The cave and the pass below the lane, with their eight Mountain Trolls, less its south-east end: the arena is nearer from there.
 * South of them, from Dad's arena on, nothing hits.
 */
const inPass = (v: PlanView) =>
    (box(v, 2895, 2925, 3636, 3653, 0) && !(v.x >= 2912 && v.z <= 3641)) || box(v, 2895, 2935, 10_000, 10_040);
const bare = (v: PlanView) => amongThrowers(v) || (heals(v) >= Math.min(BARE_HP, v.hp.max) && heals(v) > CROSSING);
/** Under the prayer over the ridge: with the points for all of it, or on among the throwers with any left. */
const covered = (v: PlanView) => canPray(v) || (missilesOn(v) && points(v) > 0 && amongThrowers(v));
const pastTrolls = (v: PlanView) => byTeleport(v) || covered(v) || bare(v);
/**
 * Where nothing hits a bot that waits. Before the ridge: the hollow by the Stronghold's door. Past it: the lane's south end, for
 * the Mountain Trolls in the pass and before Dad's arena. Every troll that hunts is 16 tiles off and more (a Mountain Troll strays 7
 * from its spawn), a Thrower Troll 30 (it strays 20 and throws 8).
 */
const REST = { x: 2867, z: 3666, level: 0 };
const LANE_REST = { x: 2910, z: 3661, level: 0 };
/** Hitpoints for the pass, where the prayer keeps nothing off: it cost up to 26, and 15 from the middle of it on. */
const PASS_HP = 50;
const HALF_PASS_HP = 30;
const under = (hp: number) => (v: PlanView) => heals(v) < Math.min(hp, v.hp.max);
/**
 * Too hurt for the ridge, and healed by waiting: with the food in the pack its full Hitpoints are enough. Under the prayer what the
 * pass will ask is waited for here, before the throwers: it is the same wait.
 */
const restsBefore = (v: PlanView) =>
    ridge(v) &&
    !amongThrowers(v) &&
    !byTeleport(v) &&
    (canPray(v) ? under(PASS_HP)(v) : !bare(v) && heals(v) + v.hp.max - (v.state.player?.hp ?? 0) > CROSSING);
const crosses = (v: PlanView) => ridge(v) && !pastRocks(v) && !byTeleport(v);
const inLane = (v: PlanView) => ridge(v) && pastRocks(v);
const restsPast = (v: PlanView) =>
    trolls(v) && !byTeleport(v) && ((inLane(v) && under(PASS_HP)(v)) || (inPass(v) && under(HALF_PASS_HP)(v)));
/** The walker takes no climb whose slip could kill, and one on the way home may cost 5. */
const CLIMB_HP = 6;
const pastPass = (v: PlanView) => trolls(v) && !ridge(v) && !inPass(v);
const restsForClimb = (v: PlanView) => pastPass(v) && !byTeleport(v) && v.hp.current < Math.min(CLIMB_HP, v.hp.max);
const rests = (v: PlanView) => restsBefore(v) || restsPast(v) || restsForClimb(v);
/** Past the rocks and still in the throwers' reach, whose last hits decide on the rest: it is asked for at the lane's end. */
const underThrowers = (v: PlanView) => inLane(v) && !byTeleport(v) && v.z > 3668;
/** Dad's arena, out of the reach of the trolls at its front. */
const ARENA_REST = { x: 2912, z: 3610, level: 0 };
/** Where to wait; past the pass's trolls it is where the bot stands. */
const restAt = (v: PlanView) =>
    inLane(v) || inPass(v) ? LANE_REST : ridge(v) ? REST : v.z > 3628 ? ARENA_REST : { x: v.x, z: v.z, level: v.floor };
/** On the band outside the ridge: the lane is a walk away, still past the throwers. */
const onBand = (v: PlanView) => underThrowers(v) && box(v, 2884, 2910, 3691, 3712, 0);
/** Nothing it keeps off comes there, and a wait would drain it. */
const prayerIdle = (v: PlanView) => !ridge(v) || (inLane(v) && v.z <= 3668) || restsBefore(v);
const DOWN = { x: 2946, z: 3368, level: 0 };
const TROLL_WALK = { tolerance: 4, flee: true, met: ['quest:troll>=10', 'quest:troll>=20'] };

export default definePlan({
    name: 'way-out',
    description: 'From an island, a ship, the Wilderness or a closed-off dungeon to where walks start',
    spells: false,
    progress: v => `${stranded(v)}|${v.coins}|${rests(v) ? v.hp.current : ''}`,
    requires: {
        "Falador Teleport's runes and Magic 37, or a place with a way out on foot (not the Fight Arena's ring and cells, nor the falls' Chalice room without A key)":
            v => byTeleport(v) || !DEAD_ENDS.some(place => stranded(v) === place),
        [`Prayer points for Protect from Missiles, Falador Teleport's runes, or over ${CROSSING} Hitpoints once healed, food counted, for the trolls' ridge`]:
            v => !ridge(v) || pastTrolls(v) || rests(v),
    },
    deadEnds: {
        ...Object.fromEntries(DEAD_ENDS.map(place => [place, (v: PlanView) => from(place)(v) && !byTeleport(v)])),
        ...FARE_DEAD_END,
        'trolls-hp': v => ridge(v) && !pastTrolls(v) && !rests(v),
    },
    phases: [
        // 6 ticks, and the server refuses it in none of them
        phase(
            teleport,
            { spell: 'falador', escape: true },
            {
                name: 'teleport-out',
                when: v => closed(v) && byTeleport(v),
                until: not(closed),
                onFail: 'retry',
                maxFails: CASTS + 1,
            },
        ),
        phase(
            travel,
            { to: { x: 3094, z: 3492 }, tolerance: 4, wilderness: true, flee: true },
            { name: 'leave-wilderness', when: from('wilderness'), ...leaving('wilderness') },
        ),
        ...DECKS.map(d =>
            locOp(`off-${d.name}`, '^Gangplank$', '^Cross$', undefined, v => onDeck(v, d.box), leaving('deck'), {
                tile: tile(d.x, d.z, 1),
            }),
        ),
        talkTo('sail-home', { npc: 'Monk of Entrana', at: at(2835, 3336, 2) }, from('entrana'), leaving('entrana'), {
            choices: ["Yes, I'm ready"],
            travels: true,
        }),
        // It lands in the Wilderness, level 32, while the phase still runs.
        locOp(
            'magic-door',
            '^Magic door$',
            '^Open$',
            at(2873, 9750),
            from('entrana-dungeon'),
            leaving('entrana-dungeon'),
            {
                wilderness: true,
                escape: true,
            },
        ),
        // Ice warriors and giants follow to the ladder: up it, whatever hits
        locOp('ice-ladder', '^Ladder$', '^Climb-up$', at(3009, 9550, 1), from('ice-dungeon'), leaving('ice-dungeon'), {
            escape: true,
            wayOutNext: true,
        }),
        // A login ends the ride: the wall lets the bot out where the crate was last put down. With the client kept, its pages go on.
        dialog('crate-dialog', v => from('crate')(v) && dialogOpen(v), leaving('crate'), { choices: ['^Yes\\.$'] }),
        locOp('crate-wall', '^Crate wall$', '^Climb-out$', undefined, from('crate'), leaving('crate')),
        itemOp('blow-out', 'Magic whistle', '^Blow$', from('grail'), leaving('grail')),
        walk('to-musa', { x: 2950, z: 3147, level: 0 }, v => from('karamja')(v) && !onKaramja(v), leaving('karamja'), {
            tolerance: 3,
            flee: true,
        }),
        ...fareHome(from('karamja')).map(p => ({ ...leaving('karamja'), ...p, maxFails: 3 })),
        // The Khazard guards' cell block: its door opens freely from the inside, once the bot is at that end of the corridor.
        walk(
            'to-block-door',
            { x: 2588, z: 3141, level: 0 },
            v => from('arena-block')(v) && !atBlockDoor(v),
            leaving('arena-block'),
            {
                tolerance: 1,
                flee: true,
            },
        ),
        locOp(
            'leave-block',
            '^Door$',
            '^Open$',
            undefined,
            v => from('arena-block')(v) && atBlockDoor(v),
            leaving('arena-block'),
            {
                tile: tile(2585, 3141),
                escape: true,
            },
        ),
        // Up from the plague house's basement too. A bot in the Rehnisons' house came in by their door, which the quest tab
        // does not show.
        walk(
            'to-manhole',
            { x: 2529, z: 3302, level: 0 },
            v => west(v) && v.z < SEWER && !near(v, 2529, 3302, 3, 0),
            leaving('west-ardougne'),
            {
                tolerance: 2,
                met: ['quest:elena>=21'],
            },
        ),
        locOp(
            'mud-pile',
            '^Mud pile$',
            '^Climb',
            at(2561, 9738, 2),
            v => west(v) && v.z >= SEWER,
            leaving('west-ardougne'),
        ),
        // open after the pipe's climb out, and closed again later
        locOp(
            'manhole-open',
            '^Manhole$',
            '^Open$',
            at(2529, 3302, 2, 0),
            v => west(v) && !v.lastDone('manhole-open') && !v.lastFailed('manhole-open'),
            { onFail: 'continue', maxFails: 6 },
        ),
        locOp('manhole-down', '^Manhole$', '^Climb-down$', at(2529, 3302, 2, 0), west, {
            onFail: 'continue',
            maxFails: 4,
            until: v => !west(v) || v.z >= SEWER,
        }),
        // past the giants and spiders by the key doors, as waterfall-rush's own walk out
        phase(
            prayer,
            { on: [MELEE], handOver: true },
            {
                name: 'melee-on',
                when: v =>
                    from('falls')(v) &&
                    !meleeOn(v) &&
                    v.level('Prayer') >= 43 &&
                    points(v) > 0 &&
                    !v.lastFailed('melee-on'),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(
            travel,
            v => ({
                to: { x: 2527, z: 3413, level: 0 },
                flee: true,
                met: ['quest:waterfall>=8'],
                ...(meleeOn(v) && { flick: MELEE }),
            }),
            { name: 'leave-falls', when: from('falls'), ...leaving('falls') },
        ),
        walk('to-ladder', { x: 3222, z: 9586, level: 0 }, from('zanaris-market'), leaving('zanaris-market'), {
            tolerance: 3,
        }),
        // --- the trolls: by the teleport, else past their ridge under the prayer, else on what the Hitpoints and food last ---
        // On the band before the walk to the lane, elsewhere on the ridge once the Hitpoints do.
        phase(
            prayer,
            { on: [MISSILES], handOver: true, escape: true },
            {
                name: 'missiles-on',
                when: v => ((crosses(v) && !rests(v)) || onBand(v)) && !missilesOn(v) && canPray(v),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        // Waited for in the game: a login starts the server's 100 ticks to the next point again.
        phase(
            travel,
            v => ({ ...TROLL_WALK, to: restAt(v), tolerance: 1, ...(missilesOn(v) && { flick: MISSILES }) }),
            {
                name: 'to-rest',
                when: v => (rests(v) || underThrowers(v)) && !near(v, restAt(v).x, restAt(v).z, 2, 0),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        phase(
            prayer,
            { off: [MISSILES], handOver: true, escape: true },
            {
                name: 'missiles-off',
                when: v => trolls(v) && missilesOn(v) && prayerIdle(v),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(wait, { ticks: 1_000 }, { name: 'rest', when: rests, until: not(rests), onFail: 'retry', maxFails: 3 }),
        // One walk from the throwers' first hit to out of their reach, the climb in it: at every end of a phase among them the bot
        // stood idle, auto-retaliate took it back towards them and the prayer drained unflicked. Split at the rocks, 5 points were
        // gone at the landing and one of two bots died there.
        phase(
            travel,
            v => ({ ...TROLL_WALK, to: LANE_REST, tolerance: 1, ...(missilesOn(v) && { flick: MISSILES }) }),
            {
                name: 'over-ridge',
                when: v => crosses(v) && (covered(v) ? missilesOn(v) : bare(v)),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        walk('leave-trolls', DOWN, v => trolls(v) && (!ridge(v) || inLane(v)), leaving('trolls'), TROLL_WALK),
    ],
});
