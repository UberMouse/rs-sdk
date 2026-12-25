// A route with an error that nobody catches in the middle of a fight (run-task.test.ts), of the kind STRAY names.
import { defineRoute } from '@conductor/lib/route';
import combat from '@conductor/tasks/combat';

const { STRAY } = process.env;
const boom = () => {
    throw new Error(`stray ${STRAY}`);
};
/** The world's tick by which its fight is on (run-task.test.ts `fought`). */
const AT = 1015;
let over = false;

export default defineRoute({
    name: 'stray',
    legs: [
        {
            name: 'fight',
            task: combat,
            params: { target: 'Goblin', skill: 'Defence', area: { x: 3222, z: 3218, radius: 10 } },
            until: v => {
                // The lint of a route asks with a stand-in for the state.
                if (!over && typeof v.state.tick === 'number' && v.state.tick >= AT) {
                    over = true;
                    if (STRAY === 'promise') void Promise.reject(new Error('stray promise'));
                    else if (STRAY === 'again and again') setInterval(boom, 20);
                    else setTimeout(boom, 0);
                }
                return v.level('Defence') >= 99;
            },
        },
    ],
});
