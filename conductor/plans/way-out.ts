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
import wait, { MAX_WAIT_TICKS } from '@conductor/tasks/wait';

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
const ridge = (v: PlanView) => trolls(v) && (v.z > 10_040 || (v.z > 3656 && v.z < 4000));
const prays = (level: number) => (v: PlanView) =>
    v.level('Prayer') >= level && (v.state.prayers?.prayerPoints ?? 0) > 0;
const canPray = prays(40);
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
const byTeleport = (v: PlanView) => canTeleport(v) && v.level('Magic') >= 37 && !v.lastFailed('teleport-out');
/** On the ridge side of its rocks or past them, down to the pass: on costs no more than back. */
const amongThrowers = (v: PlanView) => box(v, 2884, 2944, 3683, 3712, 0) || pastRocks(v);
/** Over the rocks at (2910,3687): the lane down to the pass's cave, which nothing else leads to. */
const pastRocks = (v: PlanView) =>
    box(v, 2903, 2944, 3643, 3682, 0) || box(v, 2911, 2944, 3683, 3712, 0) || box(v, 2908, 2910, 3691, 3712, 0);
const bare = (v: PlanView) => amongThrowers(v) || (heals(v) >= Math.min(BARE_HP, v.hp.max) && heals(v) > CROSSING);
const pastTrolls = (v: PlanView) => byTeleport(v) || canPray(v) || missilesOn(v) || bare(v);
/**
 * Where nothing hits a bot that waits. Before the ridge: the hollow by the Stronghold's door. Past it: the lane's south end, for
 * the Mountain Trolls in the pass and before Dad's arena. Every troll that hunts is 16 tiles off and more (a Mountain Troll strays 7
 * from its spawn), a Thrower Troll 30 (it strays 20 and throws 8).
 */
const REST = { x: 2867, z: 3666, level: 0 };
const LANE_REST = { x: 2910, z: 3661, level: 0 };
/** Hitpoints for the pass without the prayer: it cost up to 26. */
const PASS_HP = 50;
/** Too hurt for the ridge, and healed by waiting: with the food in the pack its full Hitpoints are enough. */
const restsBefore = (v: PlanView) =>
    ridge(v) && !pastTrolls(v) && heals(v) + v.hp.max - (v.state.player?.hp ?? 0) > CROSSING;
const crosses = (v: PlanView) => ridge(v) && !byTeleport(v) && !canPray(v) && !missilesOn(v);
const restsPast = (v: PlanView) => crosses(v) && pastRocks(v) && v.z < 4000 && heals(v) < Math.min(PASS_HP, v.hp.max);
const rests = (v: PlanView) => restsBefore(v) || restsPast(v);
/** Past the rocks and still in the throwers' reach, whose last hits decide on the rest: it is asked for at the lane's end. */
const underThrowers = (v: PlanView) => crosses(v) && pastRocks(v) && v.z > 3668;
const restAt = (v: PlanView) => (pastRocks(v) ? LANE_REST : REST);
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
        // 6 ticks, and the server refuses it in none of them
        phase(
            teleport,
            { spell: 'falador' },
            {
                name: 'teleport-out',
                when: v => closed(v) && byTeleport(v),
                until: not(closed),
                onFail: 'continue',
                maxFails: 2,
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
                when: v => from('falls')(v) && !meleeOn(v) && prays(43)(v) && !v.lastFailed('melee-on'),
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
        // The rocks' script holds the bot for 3 ticks after it stands on the other side and drops every click. A walk made of both
        // stood there until the next hit, which auto-retaliate answered by going back to the throwers: 2 of 4 bots died.
        phase(
            wait,
            { ticks: 3, inFight: true },
            {
                name: 'off-rocks',
                when: v => crosses(v) && v.lastDone('over-rocks') && pastRocks(v),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        // Waited for in the game: a login starts the server's 100 ticks to the next point again.
        phase(travel, v => ({ to: restAt(v), tolerance: 1, flee: true }), {
            name: 'to-rest',
            when: v => (rests(v) || underThrowers(v)) && !near(v, restAt(v).x, restAt(v).z, 2, 0),
            onFail: 'retry',
            maxFails: 3,
        }),
        phase(
            wait,
            { ticks: MAX_WAIT_TICKS },
            { name: 'rest', when: rests, until: not(rests), onFail: 'retry', maxFails: 3 },
        ),
        // By themselves, for `off-rocks`.
        locOp(
            'over-rocks',
            '^Rocks$',
            '^Climb$',
            at(2909, 3687, 0),
            v => crosses(v) && bare(v) && !pastRocks(v),
            { onFail: 'retry', maxFails: 3 },
            { tile: tile(2910, 3687), escape: true, handOver: true },
        ),
        phase(
            prayer,
            { on: [MISSILES], handOver: true },
            {
                name: 'missiles-on',
                when: v => ridge(v) && !missilesOn(v) && canPray(v),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        walk(
            'past-ridge',
            DOWN,
            v => ridge(v) && missilesOn(v),
            { onFail: 'retry', maxFails: 3, until: not(ridge) },
            {
                ...TROLL_WALK,
                flick: MISSILES,
            },
        ),
        phase(
            prayer,
            { off: [MISSILES], handOver: true },
            {
                name: 'missiles-off',
                when: v => trolls(v) && !ridge(v) && missilesOn(v),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        walk(
            'leave-trolls',
            DOWN,
            v => trolls(v) && (!ridge(v) || (!canPray(v) && bare(v))),
            leaving('trolls'),
            TROLL_WALK,
        ),
    ],
});
