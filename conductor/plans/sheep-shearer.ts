// Sheep Shearer (server/content/scripts/quests/quest_sheep, areas/area_lumbridge/scripts/fred_the_farmer.rs2).
// Fred the Farmer (3190,3273) asks for 20 balls of wool; the unsheared sheep graze in his pen (3193-3210, 3261-3272);
// the Lumbridge Castle spinning wheel (3209,3212, level 1) spins the wool; Fred takes the balls one per tick.
// Start save: lib:sheep-shearer-start (shears in the pack, Lumbridge courtyard).
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, F, talkTo } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { started } from '@conductor/plans/lib/view';
import interact from '@conductor/tasks/interact';
import spinning from '@conductor/tasks/spinning';

const ID = 'sheep';
const fred = { npc: '^Fred the Farmer$', at: at(3190, 3273, 3, 0) };
const R = F(10);
const balls = (v: PlanView) => v.inv('Ball of wool');
const wool = (v: PlanView) => v.inv('Wool');

// A shear that finds no woolly sheep in reach fails; a copy below gets the turn (sheep regrow wool in time).
const shear = (name: string) =>
    phase(
        interact,
        {
            target: 'npc',
            name: '^Sheep$',
            use: { item: '^Shears$' },
            npcId: 43,
            expect: 'you get some wool',
            at: at(3200, 3266, 3),
        },
        { name, when: v => started(v, ID) && wool(v) < 20 && balls(v) === 0, ...F(40) },
    );

export default questPlan(ID, {
    name: 'sheep-shearer',
    description:
        'Sheep Shearer: Fred, shear 20 wool in his pen, spin it at the Lumbridge Castle wheel, hand in 20 balls.',
    // The quest tab, then the wool gathered (any, half the 20) and the balls spun.
    progress: v =>
        [v.quest(ID), wool(v) > 0 ? 'wool' : '', wool(v) >= 10 ? 'half' : '', balls(v) > 0 ? 'balls' : ''].join('|'),
    phases: [
        talkTo('hand-in', fred, v => started(v, ID) && balls(v) >= 20 && v.last?.phase !== 'hand-in', R),
        talkTo('hand-in-again', fred, v => started(v, ID) && balls(v) > 0 && wool(v) === 0, R),
        phase(
            spinning,
            { material: 'wool', wheel: { x: 3209, z: 3213, level: 1 } },
            { name: 'spin', when: v => wool(v) >= 20 || (wool(v) > 0 && v.free === 0), ...R },
        ),
        ...['shear', 'shear2', 'shear3', 'shear4'].map(name => shear(name)),
        talkTo('fred-start', fred, v => v.quest(ID) === 'none', undefined, {
            choices: ['looking for a quest', 'Yes okay'],
        }),
    ],
});
