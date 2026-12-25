// From a place no walk leaves (plans/lib/way-out.ts) to where walks start: Edgeville, Port Sarim, Ardougne or Zanaris' ladder. The
// `way-out` prep of every Iron Man leg, whose `until` ends it: a leg that goes on from an island is not brought off it.
import { definePlan, phase } from '@conductor/lib/plan';
import { FARE_DEAD_END, fareHome } from '@conductor/plans/lib/karamja';
import { at, dialog, itemOp, locOp, talkTo, tile, walk } from '@conductor/plans/lib/phases';
import { box, dialogOpen, near, onKaramja } from '@conductor/plans/lib/view';
import { DEAD_ENDS, DECKS, onDeck, stranded, type Stranded } from '@conductor/plans/lib/way-out';
import type { PlanView } from '@conductor/lib/plan';
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import {
    byTeleport,
    CASTS,
    CROSSING,
    pastTrolls,
    points,
    rests,
    ridge,
    trollsOut,
} from '@conductor/plans/lib/trolls-out';
import prayer from '@conductor/tasks/prayer';
import teleport from '@conductor/tasks/teleport';
import travel from '@conductor/tasks/travel';

const not = (c: (v: PlanView) => boolean) => (v: PlanView) => !c(v);
const from = (place: Stranded) => (v: PlanView) => stranded(v) === place;
const west = from('west-ardougne');
/**
 * What takes the bot out of `place` ends the moment it stands outside: a walk may have opened the door already, and the
 * walk back to the door's stand and a second Open would put the bot in again (the Fight Arena's guard, straight to the ring).
 */
const leaving = (place: Stranded) => ({ onFail: 'retry', maxFails: 3, until: not(from(place)) }) as const;

/** The west end of the corridor, inside the door. */
const atBlockDoor = (v: PlanView) => box(v, 2585, 2592, 3139, 3141, 0);
/** Below it (z under 9695) is the plague house's basement, whose way out is the stairs. */
const SEWER = 9695;

const MELEE = 'Protect from Melee' as const;
const meleeOn = (v: PlanView) => prayerActive(v.state, prayerIndex(MELEE)!);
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
        ...trollsOut(),
    ],
});
