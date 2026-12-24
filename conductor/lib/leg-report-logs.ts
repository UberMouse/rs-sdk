// The files behind lib/leg-report.ts: the report of the leg whose plan log has just been closed.
import { readFileSync } from 'node:fs';
import { type Mark, marksOf, type PaceReference } from './leg-pace';
import { besidePlan, legOf, type LoggedTry, paceEvents, startXpOf, triesOf } from './leg-pace-logs';
import { failedWith, legReport, type Try } from './leg-report';
import { type LogEvent, parseNdjson } from './run-watchdog';
import { BASE_TICK_MS, logTickMs } from './tick-rate';

const read = (file: string): string => {
    try {
        return readFileSync(file, 'utf8');
    } catch {
        return '';
    }
};
export const tryOf = (file: string, events: readonly LogEvent[]): Try => ({
    events,
    progress: log =>
        parseNdjson(
            read(besidePlan(file, log))
                .split('\n')
                .filter(l => l.slice(0, 80).includes('"type":"progress"'))
                .join('\n'),
        ),
});

const mark = (at: Record<string, number>): Mark => ({ tick: 0, xp: at, away: 0, edge: true });

/** The line for the leg a plan log ran, or null: it is no leg's, has not ended, or there is nothing to say. */
export function reportOf(planFile: string, reference?: PaceReference): string | null {
    const events = paceEvents(read(planFile));
    const leg = legOf(events);
    const done = events.some(e => e.type === 'result' && e.status === 'done');
    const trouble = failedWith(events);
    if (leg === undefined || (!done && trouble === null)) return null;
    const xp = startXpOf(planFile, events);
    const before = triesOf(planFile, leg, xp);
    const tries: LoggedTry[] = [...before, { file: planFile, events, xp }];
    const start = tries.find(t => t.xp)?.xp ?? {};
    const tickMs = logTickMs(events) ?? BASE_TICK_MS;
    const gaps = tries.slice(1).map((t, i) => t.events[0]!.t - tries[i]!.events.at(-1)!.t);
    return legReport({
        leg,
        tries: tries.map(t => tryOf(t.file, t.events)),
        from: mark(start),
        to: marksOf(events, [], mark(xp ?? start)).marks.at(-1)!,
        last: mark(xp ?? start),
        trouble,
        before: before.flatMap(t => failedWith(t.events) ?? []),
        between: Math.round(gaps.reduce((n, g) => n + Math.max(0, g), 0) / tickMs),
        ...(reference && { reference }),
    });
}
