// Picks who describes the run for the "right now" panel (now.ts), and adds what the run watchdog has found.
import { basicsNow } from './basics';
import type { Now, NowInput } from './now';
import { isSlayerPlan, slayerNow } from './slayer';

/**
 * The plans with facts of their own, by plan name: each gets the defaults to fill in or replace. A new one is a line here and a pure
 * function beside lib/now/slayer.ts; what only concerns one task goes in its row of lib/now/tasks.ts.
 */
const PLANS: readonly [match: (plan: string) => boolean, describe: (input: NowInput, basics: Now) => Now][] = [
    [isSlayerPlan, slayerNow],
];

/** The run watchdog's signals (lib/run-watchdog.ts), for a person to read. */
const SIGNALS: Readonly<Record<string, string>> = {
    loop: 'Going round in circles',
    stall: 'No progress for a long while',
    idle: 'Nothing has changed for minutes',
    overrun: 'This step takes far longer than it did before',
    'short-trip': 'Brings back small loads: most of the time goes on walking',
    // the same, as a run before 2026-12-24 logged it
    starved: 'Brings back small loads: most of the time goes on walking',
    unmeasured: 'Nothing says how fast this should go',
    detour: 'Taking a long way round',
    resting: 'Standing still until its Hitpoints are back',
    lowrate: 'Slower than this work usually goes',
    crowded: 'Slowed by other players at the spot',
    'visible-not-taken': 'Leaves something it wants lying beside it',
    danger: 'Low on Hitpoints with no food left',
};

/** What the watchdog has said since the phase being played began. */
const found = ({ events, phase }: NowInput): string[] =>
    events
        .filter(e => e.type === 'watchdog' && phase?.open === true && e.t >= phase.startedAt)
        .flatMap(e => SIGNALS[String(e.signal)] ?? []);

export function describeNow(input: NowInput): Now {
    const basics = basicsNow(input);
    const now = PLANS.find(([match]) => match(input.plan))?.[1](input, basics) ?? basics;
    // the pace says it with its figures
    const said = now.pace?.slow ? found(input).filter(a => a !== SIGNALS.lowrate) : found(input);
    return { ...now, alarms: [...new Set([...now.alarms, ...said])] };
}
