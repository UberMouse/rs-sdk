// What a `tick3` woodcutting or fishing phase needs in the pack (actions/tick3.ts): a knife and a plain log.
// `get-knife` here and `beat-logs` (tick3-logs.ts) hand the turn on once they give up: without the two the work
// goes the normal way.
import { type Phase, phase, type Predicate } from '@conductor/lib/plan';
import { upTo } from '@conductor/plans/lib/phases';
import pickup from '@conductor/tasks/pickup';

/** The bank `keep` entries for the two. */
export const BEAT_KEEP = ['Knife', 'Logs'];

/** Spare logs: a late beat can cut one (learnings/fletching.md). */
export const BEAT_LOGS = 3;

/** A withdraw that tops the pack up to `count`: kept items stay in the pack, so a plain `upTo` would add more each trip. */
const topUp = (item: string, count: number) => ({ ...upTo(item, count), fillTo: { items: [item], count } });
export const BEAT_KNIFE = topUp('Knife', 1);
export const BEAT_LOG_STOCK = topUp('Logs', BEAT_LOGS);

/** Takes the knife that spawns at `at`, when the pack holds none. */
export const getKnife = (at: { x: number; z: number }, when: Predicate = () => true): Phase =>
    phase(
        pickup,
        { area: { ...at, radius: 3 }, items: [{ item: 'Knife', tiles: [at] }], maxWaitTicks: 120 },
        {
            name: 'get-knife',
            when: v => v.inv('Knife') === 0 && v.runs('get-knife') < 2 && when(v),
            onFail: 'continue',
        },
    );
