// Dusty key from a fresh start in Taverley Dungeon: kill the Jailer (drops Jail key), unlock Velrak's cell, ask Velrak for the Dusty key.
import { retryUnhurt } from '@conductor/lib/on-fail';
import { definePlan, phase } from '@conductor/lib/plan';
import { sameSideOfDoor } from '@conductor/lib/area';
import { FOODS } from '@conductor/lib/food';
import { at, interactUse, talkTo, tile, walk } from '@conductor/plans/lib/phases';
import { has } from '@conductor/plans/lib/view';
import { against } from '@conductor/plans/lib/weapon';
import combat from '@conductor/tasks/combat';

/** He takes 100 ticks to come back. */
const WEAPON = against('jailer', { rested: true });
/** Velrak's cell: the door at (2931,9690) shuts behind the bot, and the talk leaves it on the cell side. */
export const inCell = (v: { x: number; z: number }) => sameSideOfDoor({ x: 2931, z: 9690 }, { x: 2931, z: 9689 }, v);

export default definePlan({
    name: 'dusty-key',
    spells: false, // on foot until a cast here has been played (conductor/docs/plans.md)
    description: 'Jailer -> Jail key -> Velrak the explorer -> Dusty key',
    until: v => v.inv('Dusty key') > 0 && !inCell(v),
    requires: { 'combat level 47+': v => (v.state.player?.combatLevel ?? 0) >= 47 },
    phases: [
        // The Jail key opens the door from either side and walks the bot through it.
        interactUse(
            'leave-cell',
            '^Jail key$',
            '^Door$',
            at(2931, 9689, 0),
            v => has(v, 'Dusty key') && has(v, 'Jail key') && inCell(v),
            { onFail: 'retry', maxFails: 3 },
            // Velrak still faces the bot after the talk, which with the fight's lingering combat flag reads as an attack:
            // the door is the way out, so `escape` lets the run start under it
            { tile: tile(2931, 9690), escape: true },
        ),
        interactUse(
            'door',
            '^Jail key$',
            '^Door$',
            at(2931, 9691, 0),
            v => has(v, 'Jail key') && !has(v, 'Dusty key') && !inCell(v),
            { onFail: 'retry', maxFails: 3 },
            { tile: tile(2931, 9690) },
        ),
        talkTo(
            'velrak',
            { npc: '^Velrak the explorer$', at: at(2931, 9685, 2) },
            v => has(v, 'Jail key') && !has(v, 'Dusty key') && inCell(v),
            { obtains: ['Dusty key'], onFail: 'retry', maxFails: 3 },
            { choices: ['know anywhere good', 'Yes please'] },
        ),
        phase(
            combat,
            v => ({
                target: 'Jailer',
                skill: 'Strength' as const,
                allowMaxed: true,
                // none held: whatever is wielded
                weapon: v.held(WEAPON) > 0 ? WEAPON : undefined,
                special: true,
                food: [...FOODS],
                loot: ['Jail key'],
                lone: true,
                area: { x: 2932, z: 9696, radius: 6 },
            }),
            {
                name: 'jailer',
                lone: true,
                when: v =>
                    !has(v, 'Jail key') &&
                    !has(v, 'Dusty key') &&
                    v.state.player!.worldZ > 9000 &&
                    v.state.player!.worldZ < 9720 &&
                    v.state.player!.worldX > 2880,
                until: v => has(v, 'Jail key'),
                onFail: retryUnhurt,
                maxFails: 3,
            },
        ),
        walk(
            'to-jailer',
            { x: 2925, z: 9700 },
            v => !has(v, 'Jail key') && !has(v, 'Dusty key'),
            { onFail: retryUnhurt, maxFails: 3 },
            {
                tolerance: 3,
                met: ['quest:dragon'],
            },
        ),
    ],
});
