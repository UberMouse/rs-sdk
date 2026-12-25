// Swamp tar for the sled's wax (Troll Romance) and the lighthouse's torch (Horror from the Deep), one each. No shop has it
// and nothing drops it: it lies about in the swamps, and another player's looks the same, so a piece is taken only once it
// is proven the map's (lib/spawn-proof.ts), which takes 310 ticks beside it. From the stand twelve of the seventeen tiles
// are in view, so one stay proves every piece the bot needs.
import type { Cond, Step } from '@conductor/plans/lib/quest-steps';
import { go, inBox, inv, not, task } from '@conductor/plans/lib/quest-steps';
import pickup from '@conductor/tasks/pickup';

const TAR = 'Swamp tar';
const STAND = { x: 3173, z: 3179 };
const beside = inBox(STAND.x - 6, STAND.x + 6, STAND.z - 6, STAND.z + 6, 0);

/** `count` Swamp tar held, fetched while `going`. */
export const swampTar = (count: number, going: Cond): Step[] => [
    task(
        'tar',
        pickup,
        {
            area: { ...STAND, radius: 6 },
            items: [{ item: TAR, count }],
            maxWaitTicks: 700,
            // rats and frogs, a hit or two
            ignoreAttackers: true,
            leaveAtOnce: true,
        },
        [going, beside, inv(TAR).lt(count)],
        { retry: 3 },
    ),
    go('to-tar', STAND, [going, not(beside), inv(TAR).lt(count)], { tol: 1 }),
];
