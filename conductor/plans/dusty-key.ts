// Dusty key from a fresh start in Taverley Dungeon: kill the Jailer (drops Jail key), unlock Velrak's cell, ask Velrak for the Dusty key.
import { definePlan, phase } from '@conductor/lib/plan';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';
import talk from '@conductor/tasks/talk';
import travel from '@conductor/tasks/travel';

const has = (v: { inv: (n: string) => number }, n: string) => v.inv(n) > 0;
/** Velrak's cell: the door at (2931,9690) shuts behind the bot, and the talk leaves it on the cell side. */
const inCell = (v: { x: number; z: number; floor: number }) => v.x >= 2929 && v.x <= 2934 && v.z >= 9680 && v.z <= 9689;

export default definePlan({
    name: 'dusty-key',
    description: 'Jailer -> Jail key -> Velrak the explorer -> Dusty key',
    until: v => v.inv('Dusty key') > 0 && !inCell(v),
    requires: { 'combat level 47+': v => (v.state.player?.combatLevel ?? 0) >= 47 },
    phases: [
        // The Jail key opens the door from either side and walks the bot through it.
        phase(
            interact,
            {
                target: 'loc',
                name: '^Door$',
                use: { item: '^Jail key$' },
                tile: { x: 2931, z: 9690 },
                at: { x: 2931, z: 9689, tolerance: 0 },
            },
            { name: 'leave-cell', when: v => has(v, 'Dusty key') && has(v, 'Jail key') && inCell(v) },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Door$',
                use: { item: '^Jail key$' },
                tile: { x: 2931, z: 9690 },
                at: { x: 2931, z: 9691, tolerance: 0 },
            },
            { name: 'door', when: v => has(v, 'Jail key') && !has(v, 'Dusty key') && v.runs('door') === 0 },
        ),
        phase(
            talk,
            {
                npc: '^Velrak the explorer$',
                at: { x: 2931, z: 9685, tolerance: 2 },
                choices: ['know anywhere good', 'Yes please'],
            },
            { name: 'velrak', when: v => has(v, 'Jail key') && !has(v, 'Dusty key') && v.runs('door') > 0 },
        ),
        phase(
            combat,
            {
                target: 'Jailer',
                skill: 'Strength',
                allowMaxed: true,
                weapon: 'Adamant longsword',
                food: ['Swordfish'],
                loot: ['Jail key'],
                area: { x: 2932, z: 9696, radius: 6 },
                respawnWaitTicks: 40,
            },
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
        phase(
            travel,
            { to: { x: 2925, z: 9700 }, tolerance: 3, met: ['quest:dragon'] },
            { name: 'to-jailer', when: v => !has(v, 'Jail key') && !has(v, 'Dusty key') },
        ),
    ],
});
