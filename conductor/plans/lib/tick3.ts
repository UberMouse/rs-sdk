// What a `tick3` woodcutting or fishing phase needs in the pack (actions/tick3.ts): a knife and a plain log. Both
// phases hand the turn on when they fail or have run often enough: without the two the work goes the normal way.
import { type Phase, phase, type Predicate } from '@conductor/lib/plan';
import pickup from '@conductor/tasks/pickup';

/** The bank `keep` entries for the two. */
export const BEAT_KEEP = ['Knife', 'Logs'];

/** Spare logs: a late beat can cut one (learnings/fletching.md). */
export const BEAT_LOGS = 3;

/** Takes the knife that spawns at `at`, when the pack holds none. */
export const getKnife = (at: { x: number; z: number }, when: Predicate = () => true): Phase =>
    phase(
        pickup,
        { area: { ...at, radius: 3 }, items: [{ item: 'Knife' }], maxWaitTicks: 120 },
        {
            name: 'get-knife',
            when: v => v.inv('Knife') === 0 && v.runs('get-knife') < 2 && when(v),
            onFail: 'continue',
        },
    );
