// A Law rune for Lost City's Lumbridge Teleport (no default shop sells one; ice warriors drop them 7/128): Falador bank for
// gear + food, Thurgo's ladder down, kill ice warriors until one drops a Law rune, climb out.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import travel from '@conductor/tasks/travel';

const inDungeon = (v: PlanView) => v.z > 9000 && v.x >= 2980 && v.x <= 3090;
const law = (v: PlanView) => v.inv('Law rune');
const food = (v: PlanView) => v.inv('Swordfish');

export default definePlan({
    name: 'lost-city-law-rune',
    description: 'Ice warriors in the Asgarnian Ice Dungeon until a Law rune drops',
    until: v => law(v) > 0 && !inDungeon(v),
    phases: [
        phase(
            interact,
            { target: 'loc', name: '^Ladder$', option: '^Climb-up$', at: { x: 3009, z: 9550, tolerance: 1 } },
            { name: 'exit', when: v => inDungeon(v) && law(v) > 0, maxFails: 5 },
        ),
        phase(
            travel,
            { to: { x: 3009, z: 9551, level: 0 }, tolerance: 1, flee: true },
            {
                name: 'flee',
                when: v => inDungeon(v) && v.state.player?.combat.inCombat === true && food(v) < 4,
                maxFails: 5,
            },
        ),
        phase(
            combat,
            {
                target: 'Ice warrior',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 3057, z: 9577, radius: 20 },
                loot: ['Law rune'],
                food: ['Swordfish'],
                respawnWaitTicks: 100,
            },
            { name: 'hunt', when: v => inDungeon(v) && food(v) >= 4, until: v => law(v) > 0, maxFails: 6 },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Ladder$',
                option: '^Climb-down$',
                at: { x: 3009, z: 3150, level: 0, tolerance: 1 },
            },
            {
                name: 'enter',
                when: v => !inDungeon(v) && law(v) === 0 && v.worn('Adamant longsword') > 0 && food(v) >= 12,
                maxFails: 5,
            },
        ),
        phase(
            items,
            { equip: ['Adamant longsword', 'Mithril platebody', 'Mithril platelegs'] },
            {
                name: 'wear',
                when: v => !inDungeon(v) && v.inv('Adamant longsword') > 0,
            },
        ),
        phase(
            bank,
            {
                area: { x: 3013, z: 3355, radius: 4 },
                withdraw: [
                    { item: 'Adamant longsword', count: 1, upTo: true },
                    { item: 'Mithril platebody', count: 1, upTo: true },
                    { item: 'Mithril platelegs', count: 1, upTo: true },
                    { item: 'Swordfish', count: 20, upTo: true },
                ],
            },
            { name: 'gear', when: v => !inDungeon(v) && law(v) === 0 && food(v) < 12 },
        ),
    ],
});
