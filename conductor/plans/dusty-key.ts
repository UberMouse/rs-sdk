// Dusty key from a fresh start in Taverley Dungeon: kill the Jailer (drops Jail key), unlock Velrak's cell, ask Velrak for the Dusty key.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { FOODS } from '@conductor/lib/food';
import { at, interactUse, talkTo, tile, walk } from '@conductor/plans/lib/phases';
import { has } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

/** Velrak's cell: the door at (2931,9690) shuts behind the bot, and the talk leaves it on the cell side. */
export const inCell = (v: { x: number; z: number }) => v.x >= 2929 && v.x <= 2934 && v.z >= 9680 && v.z <= 9689;

/** Jailer weapons, best first: the fight takes the first one held or worn, else whatever is wielded. */
const WEAPONS = [
    'Dragon longsword',
    'Rune scimitar',
    'Adamant longsword',
    'Adamant scimitar',
    'Mithril scimitar',
    'Steel scimitar',
];
const bestWeapon = (v: PlanView) => WEAPONS.find(w => v.held(new RegExp(`^${w}$`, 'i')) > 0);

export default definePlan({
    name: 'dusty-key',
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
            v => has(v, 'Jail key') && !has(v, 'Dusty key') && v.runs('door') === 0,
            undefined,
            { tile: tile(2931, 9690) },
        ),
        talkTo(
            'velrak',
            { npc: '^Velrak the explorer$', at: at(2931, 9685, 2) },
            v => has(v, 'Jail key') && !has(v, 'Dusty key') && v.runs('door') > 0,
            undefined,
            { choices: ['know anywhere good', 'Yes please'] },
        ),
        phase(
            combat,
            v => ({
                target: 'Jailer',
                skill: 'Strength' as const,
                allowMaxed: true,
                weapon: bestWeapon(v),
                food: [...FOODS],
                loot: ['Jail key'],
                lootMakeRoom: 'eat' as const,
                area: { x: 2932, z: 9696, radius: 6 },
                respawnWaitTicks: 40,
            }),
            {
                name: 'jailer',
                when: v =>
                    !has(v, 'Jail key') &&
                    !has(v, 'Dusty key') &&
                    v.state.player!.worldZ > 9000 &&
                    v.state.player!.worldZ < 9720 &&
                    v.state.player!.worldX > 2880,
                until: v => has(v, 'Jail key'),
            },
        ),
        walk('to-jailer', { x: 2925, z: 9700 }, v => !has(v, 'Jail key') && !has(v, 'Dusty key'), undefined, {
            tolerance: 3,
            met: ['quest:dragon'],
        }),
    ],
});
