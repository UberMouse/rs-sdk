// A route killed in the middle of a fight (run-task.test.ts): the chop leg is met by then, and the fight outlasts the test.
import { defineRoute } from '@conductor/lib/route';
import combat from '@conductor/tasks/combat';
import smoke from './smoke';

export default defineRoute({
    name: 'fight-kill',
    legs: [
        smoke.legs[0]!,
        {
            name: 'fight',
            task: combat,
            params: { target: 'Goblin', skill: 'Defence', area: { x: 3222, z: 3218, radius: 10 } },
            until: v => v.level('Defence') >= 99,
        },
    ],
});
