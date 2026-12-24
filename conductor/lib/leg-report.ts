// The report of a route leg that has ended: how far it is over its figure (lib/leg-pace.ts), and where the difference went. Not
// an alarm: the leg is over, and what it says is for the next run. Pure; leg-report-logs.ts reads the files.
import { type LegPace, legFigure, type Mark, PACE_REFERENCE, type PaceReference, ticksOn } from './leg-pace';
import type { LogEvent } from './run-watchdog';
import { BANK_TASKS, IDLE_TASKS, TRAVEL_TASKS } from './time-share';

/** A leg is said when it took this many ticks more than its figure, and REPORT_SHARE of the figure more. */
export const REPORT_TICKS = 250;
export const REPORT_SHARE = 0.15;

/** Where a leg's ticks went. */
export interface LegParts {
    /** Walks, teleports, banks and shops, standing in them left out. */
    road: number;
    /** Waits, the time between phase runs, and reports half a minute apart with the same place, pack and XP. */
    still: number;
    /** Phase runs that failed and gained nothing, and the whole of a try that did. */
    failed: number;
    work: number;
}
export const PARTS = ['road', 'still', 'failed', 'work'] as const;
const NAMES: Record<(typeof PARTS)[number], string> = {
    road: 'walking and banking',
    still: 'standing or waiting',
    failed: 'failed tries',
    work: 'the work itself',
};

/** One run of the leg's plan: its log, and the progress reports of each of its phase runs by their log's name. */
export interface Try {
    events: readonly LogEvent[];
    progress(logFile: string): readonly LogEvent[];
}

/** Why a plan run failed; null for one that is done, still runs, or was killed (a restart is no end of the leg). */
export function failedWith(events: readonly LogEvent[]): string | null {
    const r = events.findLast(e => e.type === 'result');
    return r && /^(failed|stuck)$/.test(String(r.status)) ? String(r.reason) : null;
}

const samePlace = (a: LogEvent, b: LogEvent) =>
    a.pos !== undefined &&
    JSON.stringify(a.pos) === JSON.stringify(b.pos) &&
    a.gained === b.gained &&
    JSON.stringify(a.inventory) === JSON.stringify(b.inventory);

export function partsOf(t: Try): LegParts {
    const phases = (t.events.find(e => e.type === 'start')?.phases ?? []) as { phase: string; task: string }[];
    const tasks = new Map(phases.map(p => [p.phase, p.task]));
    const out: LegParts = { road: 0, still: 0, failed: 0, work: 0 };
    let open: LogEvent | null = null;
    let last: number | null = null;
    let made = false;
    const reportsOf = (e: LogEvent) =>
        t.progress(String(e.logFile)).filter(p => p.type === 'progress' && typeof p.tick === 'number');
    /** Books `ticks` of a phase run that got somewhere. */
    const book = (e: LogEvent, ticks: number, reports: readonly LogEvent[]) => {
        const task = tasks.get(String(e.phase)) ?? '';
        const stood = reports
            .slice(1)
            .reduce((n, p, i) => n + (samePlace(reports[i]!, p) ? Number(p.tick) - Number(reports[i]!.tick) : 0), 0);
        const still = IDLE_TASKS.has(task) ? ticks : Math.min(ticks, Math.max(0, stood));
        out.still += still;
        out[TRAVEL_TASKS.has(task) || BANK_TASKS.has(task) ? 'road' : 'work'] += ticks - still;
    };
    for (const e of t.events) {
        if ((e.type !== 'phase-start' && e.type !== 'phase-end') || typeof e.tick !== 'number') continue;
        const ticks = ticksOn(last, e.tick);
        last = e.tick;
        if (e.type === 'phase-start' || !open) {
            out.still += ticks;
            open = e.type === 'phase-start' ? e : null;
            continue;
        }
        const gained = Object.values((e.xpGained ?? {}) as Record<string, number>).some(v => v > 0);
        made ||= gained;
        if (e.status !== 'done' && !gained && !IDLE_TASKS.has(tasks.get(String(e.phase)) ?? '')) out.failed += ticks;
        else book(open, ticks, reportsOf(open));
        open = null;
    }
    // a run that was killed leaves its phase open: it is known up to its last report
    if (open && last !== null) {
        const reports = reportsOf(open);
        const end = reports.at(-1);
        if (end) book(open, ticksOn(last, Number(end.tick)), reports);
    }
    // a try that failed and brought nothing: its walks were for nothing too
    if (!made && failedWith(t.events) !== null) return { road: 0, still: 0, failed: totalOf(out), work: 0 };
    return out;
}

export const addParts = (a: LegParts, b: LegParts): LegParts => ({
    road: a.road + b.road,
    still: a.still + b.still,
    failed: a.failed + b.failed,
    work: a.work + b.work,
});
export const totalOf = (p: LegParts): number => PARTS.reduce((n, k) => n + p[k], 0);

export interface EndedLeg {
    leg: string;
    /** The tries since the leg was last done, the one that has just ended last. */
    tries: readonly Try[];
    /** The account's XP when the first of them began and when the last ended. */
    from: Mark;
    to: Mark;
    /** The account's XP when the last one began. */
    last: Mark;
    /** Why the last try failed, or that it ended done without the leg's goal; null for a leg that is done. */
    trouble: string | null;
    /** The troubles of the tries before: one that comes again is not said again. */
    before: readonly string[];
    /** Ticks the run waited, or played other legs, between the tries. */
    between: number;
    reference?: PaceReference;
}

/** Two troubles are the same when only their numbers differ. */
export const sameTrouble = (a: string, b: string): boolean => a.replace(/\d+/g, '#') === b.replace(/\d+/g, '#');

const signed = (n: number) => (n < 0 ? `-${-n}` : `+${n}`);
const TROUBLE_CHARS = 160;

const far = (ticks: number, figure: number) => ticks - figure > REPORT_TICKS && ticks - figure > REPORT_SHARE * figure;

/** The line for a leg that has ended, or null where there is nothing to say of it. */
export function legReport(e: EndedLeg): string | null {
    const ref: readonly LegPace[] = (e.reference ?? PACE_REFERENCE).legs[e.leg] ?? [];
    const each = e.tries.map(partsOf);
    const parts = each.reduce(addParts, { road: 0, still: 0, failed: 0, work: 0 });
    const ticks = totalOf(parts);
    const tries = `${e.tries.length > 1 ? ` in ${e.tries.length} tries` : ''}${e.between > 0 ? ` with ${e.between} ticks of waits or other legs between` : ''}`;
    const figure = ref.length > 0 ? legFigure(e.leg, ref, e.from, e.to) : null;
    const over = figure === null ? 0 : ticks - figure.ticks;
    const slow = figure !== null && far(ticks, figure.ticks);
    if (e.trouble === null && !slow) return null;
    // the same trouble again is said once more, by the try that takes the leg over its figure
    if (e.trouble !== null && e.before.some(b => sameTrouble(b, e.trouble!))) {
        const then = ref.length > 0 ? legFigure(e.leg, ref, e.from, e.last).ticks : 0;
        if (!slow || far(ticks - totalOf(each.at(-1)!), then)) return null;
    }
    const head = `${e.leg} ${e.trouble === null ? 'done' : 'ENDED SHORT'}: ${ticks} ticks${tries}${figure === null ? ', no figure for it' : figure.ticks < 1 ? ', none of its XP made' : `, figure ${Math.round(figure.ticks)}`}`;
    const why = e.trouble === null ? '' : `; ${e.trouble.slice(0, TROUBLE_CHARS)}`;
    // the run that did it best, as far as its parts are known, for the XP made here
    const best = ref
        .filter(p => p.parts)
        .map(p => ({ p, share: legFigure(e.leg, [p], e.from, e.to).ticks / p.ticks }))
        .toSorted((a, b) => a.p.ticks * a.share - b.p.ticks * b.share)[0];
    if (!slow || !best) return `${head}${why}`;
    const more = PARTS.map(k => ({ k, n: Math.round(parts[k] - best.p.parts![k] * best.share) }))
        .filter(d => Math.abs(d.n) >= 0.1 * over)
        .toSorted((a, b) => b.n - a.n);
    return `${head}${why}; against ${best.p.run} (${Math.round(best.p.ticks * best.share)}): ${more.map(d => `${NAMES[d.k]} ${signed(d.n)}`).join(', ')}`;
}
