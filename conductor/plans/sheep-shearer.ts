// Sheep Shearer (server/content/scripts/quests/quest_sheep, areas/area_lumbridge/scripts/fred_the_farmer.rs2).
// Fred the Farmer (3190,3273) asks for 20 balls of wool; the unsheared sheep graze in his pen (3193-3210, 3261-3272);
// the Lumbridge Castle spinning wheel (3209,3212, level 1) spins the wool; Fred takes the balls one per tick.
// Start save: lib:sheep-shearer-start (shears in the pack, Lumbridge courtyard).
import { begun, inv, just, not, questSteps, started, talk, task, who } from '@conductor/plans/lib/quest-steps';
import interact from '@conductor/tasks/interact';
import spinning from '@conductor/tasks/spinning';

const ID = 'sheep';
const fred = who('Fred the Farmer', [3190, 3273, 3, 0]);
const balls = inv('Ball of wool');
const wool = inv('Wool');

// A shear that finds no woolly sheep in reach fails; a copy below gets the turn (sheep regrow wool in time).
const shear = (name: string) =>
    task(
        name,
        interact,
        {
            target: 'npc',
            name: '^Sheep$',
            use: { item: '^Shears$' },
            npcId: 43,
            expect: 'you get some wool',
            at: { x: 3200, z: 3266, tolerance: 3 },
        },
        [started(ID), wool.lt(20), balls.none],
        { skip: 40 },
    );

export default questSteps(ID, {
    name: 'sheep-shearer',
    description:
        'Sheep Shearer: Fred, shear 20 wool in his pen, spin it at the Lumbridge Castle wheel, hand in 20 balls.',
    fails: { skip: 10 },
    // The quest tab, then the wool gathered (any, half the 20) and the balls spun.
    flags: { wool: wool.some, half: wool.ge(10), balls: balls.some },
    steps: [
        talk('hand-in', fred, [started(ID), balls.ge(20), not(just('hand-in'))]),
        talk('hand-in-again', fred, [started(ID), balls.some, wool.none]),
        task(
            'spin',
            spinning,
            { material: 'wool', wheel: { x: 3209, z: 3213, level: 1 } },
            v => wool(v) >= 20 || (wool(v) > 0 && v.free === 0),
        ),
        ...['shear', 'shear2', 'shear3', 'shear4'].map(name => shear(name)),
        talk('fred-start', fred, not(begun(ID)), { bare: true, ch: ['looking for a quest', 'Yes okay'] }),
    ],
});
