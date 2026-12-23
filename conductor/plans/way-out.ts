// From a place no walk leaves (plans/lib/way-out.ts) to where walks start: Edgeville, Port Sarim, Ardougne or Zanaris' ladder. The
// `way-out` prep of every Iron Man leg, whose `until` ends it: a leg that goes on from an island is not brought off it.
import { definePlan, phase } from '@conductor/lib/plan';
import { fareHome } from '@conductor/plans/lib/karamja';
import { at, itemOp, locOp, talkTo, tile, walk } from '@conductor/plans/lib/phases';
import { near, onKaramja } from '@conductor/plans/lib/view';
import { DECKS, onDeck, stranded, type Stranded } from '@conductor/plans/lib/way-out';
import type { PlanView } from '@conductor/lib/plan';
import travel from '@conductor/tasks/travel';

const from = (place: Stranded) => (v: PlanView) => stranded(v) === place;
const west = from('west-ardougne');
const AGAIN = { onFail: 'retry', maxFails: 3 } as const;

export default definePlan({
    name: 'way-out',
    description: 'From an island, a ship, the Wilderness or a closed-off dungeon to where walks start',
    spells: false,
    progress: v => `${stranded(v)}|${v.coins}`,
    phases: [
        phase(
            travel,
            { to: { x: 3094, z: 3492 }, tolerance: 4, wilderness: true, flee: true },
            { name: 'leave-wilderness', when: from('wilderness'), ...AGAIN },
        ),
        ...DECKS.map(d =>
            locOp(`off-${d.name}`, '^Gangplank$', '^Cross$', undefined, v => onDeck(v, d.box), AGAIN, {
                tile: tile(d.x, d.z, 1),
            }),
        ),
        talkTo('sail-home', { npc: 'Monk of Entrana', at: at(2835, 3336, 2) }, from('entrana'), AGAIN, {
            choices: ["Yes, I'm ready"],
            travels: true,
        }),
        // It lands in the Wilderness, level 32, while the phase still runs.
        locOp('magic-door', '^Magic door$', '^Open$', at(2873, 9750), from('entrana-dungeon'), AGAIN, {
            wilderness: true,
            escape: true,
        }),
        itemOp('blow-out', 'Magic whistle', '^Blow$', from('grail'), AGAIN),
        walk('to-musa', { x: 2950, z: 3147, level: 0 }, v => from('karamja')(v) && !onKaramja(v), AGAIN, {
            tolerance: 3,
            flee: true,
        }),
        ...fareHome(from('karamja')),
        // the Khazard guards' cell block, south and east of the arena: its door opens from the inside
        locOp('leave-block', '^Door$', '^Open$', at(2586, 3141, 0), from('arena-block'), AGAIN, {
            tile: tile(2585, 3141),
        }),
        // a bot in the Rehnisons' house came in by their door, which the quest tab does not show
        walk(
            'to-manhole',
            { x: 2529, z: 3302, level: 0 },
            v => west(v) && v.z < 9000 && !near(v, 2529, 3302, 3, 0),
            AGAIN,
            {
                tolerance: 2,
                met: ['quest:elena>=21'],
            },
        ),
        locOp('mud-pile', '^Mud pile$', '^Climb', at(2561, 9738, 2), v => west(v) && v.z > 9000, AGAIN),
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
        }),
        walk('to-ladder', { x: 3222, z: 9586, level: 0 }, from('zanaris-market'), AGAIN, { tolerance: 3 }),
        walk('leave-trolls', { x: 2946, z: 3368, level: 0 }, from('trolls'), AGAIN, {
            tolerance: 4,
            flee: true,
            met: ['quest:troll>=20'],
        }),
    ],
});
