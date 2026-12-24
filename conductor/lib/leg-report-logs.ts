// The files behind lib/leg-report.ts: the report of a leg the route has just closed.
import type { LogEvent } from './run-logs';
import { readFileSync } from 'node:fs';
import { type Mark, marksOf, type PaceReference } from './leg-pace';
import {
    besidePlan,
    legOf,
    type LoggedTry,
    openReports,
    paceEvents,
    progressOf,
    routeNameOf,
    startXpOf,
    triesOf,
} from './leg-pace-logs';
import { type LegOutcome, legReport, troubleOf, type Try } from './leg-report';
import { BASE_TICK_MS, logTickMs } from './tick-rate';

const read = (file: string): string => {
    try {
        return readFileSync(file, 'utf8');
    } catch {
        return '';
    }
};
export function tryOf(file: string, events: readonly LogEvent[], outcome?: LegOutcome): Try {
    const open = events.findLast(e => e.type === 'phase-start' || e.type === 'phase-end');
    return {
        events,
        trouble: troubleOf(events, outcome),
        progress: log =>
            open?.type === 'phase-start' && open.logFile === log
                ? openReports(file, events)
                : progressOf(read(besidePlan(file, log))),
    };
}

const mark = (at: Record<string, number>): Mark => ({ tick: 0, xp: at, away: 0, edge: true });

/**
 * The line for the leg a plan log ran, or null: it is no leg's, has not ended, or there is nothing to say. `outcome` is the route's
 * word on the leg and goes before the plan's own; with it a leg that ended short is said though its log is gone.
 */
export function reportOf(planFile: string | null, outcome?: LegOutcome, reference?: PaceReference): string | null {
    // left out by the route: nothing was played
    if (outcome?.status === 'skipped') return null;
    const events = planFile === null ? [] : paceEvents(read(planFile));
    const leg = outcome?.leg ?? legOf(events);
    const trouble = troubleOf(events, outcome);
    const done = outcome ? outcome.status === 'done' : events.some(e => e.type === 'result' && e.status === 'done');
    if (leg === undefined || (!done && trouble === null)) return null;
    if (planFile === null || !events.some(e => e.type === 'start'))
        return trouble && `${leg} ENDED SHORT: ${trouble}; ${planFile === null ? 'it ran no plan' : 'its log is gone'}`;
    const xp = startXpOf(planFile, events);
    const before = triesOf(planFile, events, leg, xp);
    const tries: LoggedTry[] = [...before, { file: planFile, events, xp }];
    const start = tries.find(t => t.xp)?.xp ?? {};
    const tickMs = logTickMs(events) ?? BASE_TICK_MS;
    const gaps = tries.slice(1).map((t, i) => t.events[0]!.t - tries[i]!.events.at(-1)!.t);
    return legReport({
        leg,
        route: routeNameOf(events),
        tries: [...before.map(t => tryOf(t.file, t.events)), tryOf(planFile, events, outcome)],
        from: mark(start),
        to: marksOf(events, [], mark(xp ?? start)).marks.at(-1)!,
        last: mark(xp ?? start),
        starts: tries.map(t => (t.xp ? mark(t.xp) : null)),
        between: Math.round(gaps.reduce((n, g) => n + Math.max(0, g), 0) / tickMs),
        ...(reference && { reference }),
    });
}
