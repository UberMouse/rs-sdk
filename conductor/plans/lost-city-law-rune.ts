// A Law rune for Lost City's Lumbridge Teleport (no default shop sells one; ice warriors drop them 7/128): Falador bank for
// gear + food, Thurgo's ladder down, kill ice warriors until one drops a Law rune, climb out.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { at, bankAt, flee, ladderDown, ladderUp, upTo, wear } from '@conductor/plans/lib/phases';
import { inCombat } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

const inDungeon = (v: PlanView) => v.z > 9000 && v.x >= 2980 && v.x <= 3090;
const law = (v: PlanView) => v.inv('Law rune');
const food = (v: PlanView) => v.inv('Swordfish');

export default definePlan({
    name: 'lost-city-law-rune',
    description: 'Ice warriors in the Asgarnian Ice Dungeon until a Law rune drops',
    until: v => law(v) > 0 && !inDungeon(v),
    phases: [
        ladderUp('exit', at(3009, 9550), v => inDungeon(v) && law(v) > 0, { maxFails: 5 }),
        flee(
            'flee',
            { x: 3009, z: 9551, level: 0 },
            v => inDungeon(v) && inCombat(v) && food(v) < 4,
            { maxFails: 5 },
            { tolerance: 1 },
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
        ladderDown(
            'enter',
            at(3009, 3150, 1, 0),
            v => !inDungeon(v) && law(v) === 0 && v.worn('Adamant longsword') > 0 && food(v) >= 12,
            { maxFails: 5 },
        ),
        wear(
            'wear',
            ['Adamant longsword', 'Mithril platebody', 'Mithril platelegs'],
            v => !inDungeon(v) && v.inv('Adamant longsword') > 0,
        ),
        bankAt(
            'gear',
            { x: 3013, z: 3355, radius: 4 },
            {
                take: [
                    upTo('Adamant longsword', 1),
                    upTo('Mithril platebody', 1),
                    upTo('Mithril platelegs', 1),
                    upTo('Swordfish', 20),
                ],
            },
            v => !inDungeon(v) && law(v) === 0 && food(v) < 12,
        ),
    ],
});
