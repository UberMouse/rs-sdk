// From a place no walk leaves (plans/lib/way-out.ts) to where walks start: Edgeville, Port Sarim, Ardougne or Zanaris' ladder. The
// `way-out` prep of every Iron Man leg, whose `until` ends it: a leg that goes on from an island is not brought off it.
import { definePlan, phase } from '@conductor/lib/plan';
import { fareHome } from '@conductor/plans/lib/karamja';
import { at, itemOp, locOp, talkTo, tile, walk } from '@conductor/plans/lib/phases';
import { box, near, onKaramja } from '@conductor/plans/lib/view';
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
 * after it, which flick nothing, may take as many again. Once it is on, what the walk to the throwers takes is not asked again.
 */
const RIDGE_POINTS = 8;
const RIDGE_POINTS_ON = 5;
const canPray = (v: PlanView) =>
    v.level('Prayer') >= 40 && points(v) >= (missilesOn(v) ? RIDGE_POINTS_ON : RIDGE_POINTS);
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
/** The cave and the pass below the lane, with their eight Mountain Trolls. South of them, from Dad's arena on, nothing hits. */
const inPass = (v: PlanView) => box(v, 2895, 2925, 3636, 3653, 0) || box(v, 2895, 2935, 10_000, 10_040);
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
const rests = (v: PlanView) => restsBefore(v) || restsPast(v);
/** Past the rocks and still in the throwers' reach, whose last hits decide on the rest: it is asked for at the lane's end. */
const underThrowers = (v: PlanView) => inLane(v) && !byTeleport(v) && v.z > 3668;
const restAt = (v: PlanView) => (inLane(v) || inPass(v) ? LANE_REST : REST);
/** Nothing it keeps off comes there, and a wait would drain it. */
const prayerIdle = (v: PlanView) => !ridge(v) || (inLane(v) && v.z <= 3668) || restsBefore(v);
/** Where the climb over them starts. */
const ROCKS = { x: 2909, z: 3687, level: 0 };
const atRocks = (v: PlanView) => near(v, ROCKS.x, ROCKS.z, 1, 0);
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
        'trolls-hp': v => ridge(v) && !pastTrolls(v) && !rests(v),
    },
    phases: [
        // The rocks' script holds the bot for 3 ticks after it stands on the other side and drops every click, a cast's too. A walk
        // made of both stood there until the next hit, which auto-retaliate answered by going back to the throwers: 2 of 4 bots died.
        // Once it stands elsewhere the hold is over, and a wait would only take it nearer to them.
        phase(
            wait,
            { ticks: 3, inFight: true, escape: true },
            {
                name: 'off-rocks',
                when: v => inLane(v) && v.lastDone('over-rocks') && near(v, 2911, 3687, 0, 0),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        // 6 ticks, and the server refuses it in none of them
        phase(
            teleport,
            { spell: 'falador' },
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
            { off: [MISSILES], handOver: true },
            {
                name: 'missiles-off',
                when: v => trolls(v) && missilesOn(v) && prayerIdle(v),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(wait, { ticks: 1_000 }, { name: 'rest', when: rests, until: not(rests), onFail: 'retry', maxFails: 3 }),
        // By themselves, for `off-rocks`, and under the prayer too: a walk ended on the other side waits its fight out there, and
        // auto-retaliate goes for the throwers.
        locOp(
            'over-rocks',
            '^Rocks$',
            '^Climb$',
            at(ROCKS.x, ROCKS.z, 0),
            v => crosses(v) && (covered(v) ? missilesOn(v) && (atRocks(v) || v.lastDone('to-rocks')) : bare(v)),
            { onFail: 'retry', maxFails: 3 },
            { tile: tile(2910, 3687), escape: true, handOver: true },
        ),
        phase(
            prayer,
            { on: [MISSILES], handOver: true },
            {
                name: 'missiles-on',
                when: v => crosses(v) && !missilesOn(v) && canPray(v),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        // As far as the rocks, or as the points last.
        walk(
            'to-rocks',
            ROCKS,
            v => crosses(v) && missilesOn(v) && covered(v),
            { onFail: 'retry', maxFails: 3, until: v => !crosses(v) || atRocks(v) || points(v) === 0 },
            { ...TROLL_WALK, tolerance: 1, flick: MISSILES },
        ),
        walk('leave-trolls', DOWN, v => trolls(v) && (!ridge(v) || inLane(v)), leaving('trolls'), TROLL_WALK),
    ],
});
