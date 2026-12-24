// The report of a route leg that has ended: how far it is over its figure (lib/leg-pace.ts), and where the difference went. Not
// an alarm by itself: the leg is over, and what it says is for the next run (wake.ts has those that got nowhere wake). Pure; leg-report-logs.ts reads the files.
import { LEG_REFILL } from './runs';
import { type LogEvent, phasesOf, xpGainedOf } from './run-logs';
import { type LegPace, legFigure, legRuns, type Mark, PACE_REFERENCE, type PaceReference, ticksOn } from './leg-pace';
import { BANK_TASKS, IDLE_TASKS, TRAVEL_TASKS } from './time-share';

/** A leg is said when it took this many ticks more than its figure, and REPORT_SHARE of the figure more. */
const REPORT_TICKS = 250;
const REPORT_SHARE = 0.15;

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
    /** Why it ended short (`troubleOf`); null where it did not. */
    trouble: string | null;
    progress(logFile: string): readonly LogEvent[];
}

/** How the route closed a leg: its LEG line (route-result.ts RouteLegRow), which knows the leg's goal where the plan's log does not. */
export interface LegOutcome {
    leg: string;
    status: string;
    goalMet?: boolean;
    code?: string;
}

/** What the trouble of an end the route goes on after begins with (wake.ts lets those pass). */
const PLANNED = 'planned';
/** Refusals of a purchase, as actions/shop.ts names them. */
const REFUSED = /failed \((out-of-stock|no-inventory-space|timeout)\b/;
/**
 * Why a plan run ended short, by names of our own: the dead end, the code, the phase and its task. Never a `reason`: those repeat what
 * the game said, and the line is sent on. Null for one that is done, still runs, or was killed (a restart is no end of the leg).
 */
export function troubleOf(events: readonly LogEvent[], outcome?: LegOutcome): string | null {
    const r = events.findLast(e => e.type === 'result');
    const status = outcome?.status ?? String(r?.status);
    if (status === 'done') {
        if (outcome?.goalMet !== false) return null;
        // the route goes on after it (Leg.deadEnds)
        return r?.deadEnd ? `${PLANNED} dead end ${String(r.deadEnd)}` : "played to its end, the leg's goal is not met";
    }
    if (!/^(failed|stuck|error)$/.test(status)) return null;
    if (!outcome && String(r?.reason).startsWith('killed by ')) return null;
    const code = outcome?.code ?? r?.code;
    const what = r?.deadEnd ? `dead end ${String(r.deadEnd)}` : code ? String(code) : status;
    // the route has fetched what it was short of, and plays on
    if (r?.deadEnd && events.some(e => e.type === LEG_REFILL)) return `${PLANNED} ${what}`;
    const last = events.findLast(e => e.type === 'phase-end');
    if (!last || last.status === 'done') return what;
    const phases = phasesOf(events);
    const task = phases.find(p => p.phase === last.phase)?.task ?? '?';
    const refused = REFUSED.exec(String(last.reason))?.[1];
    return `${what}, last ${String(last.phase)} (${task}${refused ? `: ${refused}` : ''})`;
}

const samePlace = (a: LogEvent, b: LogEvent) =>
    a.pos !== undefined &&
    JSON.stringify(a.pos) === JSON.stringify(b.pos) &&
    a.gained === b.gained &&
    JSON.stringify(a.inventory) === JSON.stringify(b.inventory);

export function partsOf(t: Try): LegParts {
    const phases = phasesOf(t.events);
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
        const gained = Object.values(xpGainedOf(e)).some(v => v > 0);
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
    if (!made && t.trouble !== null) return { road: 0, still: 0, failed: totalOf(out), work: 0 };
    return out;
}

export const addParts = (a: LegParts, b: LegParts): LegParts => ({
    road: a.road + b.road,
    still: a.still + b.still,
    failed: a.failed + b.failed,
    work: a.work + b.work,
});
const totalOf = (p: LegParts): number => PARTS.reduce((n, k) => n + p[k], 0);

export interface EndedLeg {
    leg: string;
    route?: string | undefined;
    /** The tries since the leg was last done, the one that has just ended last. */
    tries: readonly Try[];
    /** The account's XP when the first of them began and when the last ended. */
    from: Mark;
    to: Mark;
    /** The account's XP when each of them began; null where it is not known. */
    starts: readonly (Mark | null)[];
    /** The account's XP when the last one began. */
    last: Mark;
    /** Ticks the run waited, or played other legs, between the tries. */
    between: number;
    reference?: PaceReference;
}

const signed = (n: number) => (n < 0 ? `-${-n}` : `+${n}`);

const far = (ticks: number, figure: number) => ticks - figure > REPORT_TICKS && ticks - figure > REPORT_SHARE * figure;

/** The line for a leg that has ended, or null where there is nothing to say of it. */
export function legReport(e: EndedLeg): string | null {
    const ref: readonly LegPace[] = legRuns(e.reference ?? PACE_REFERENCE, e.leg, e.route);
    const { trouble } = e.tries.at(-1)!;
    const each = e.tries.map(partsOf);
    const parts = each.reduce(addParts, { road: 0, still: 0, failed: 0, work: 0 });
    const ticks = totalOf(parts);
    const tries = `${e.tries.length > 1 ? ` in ${e.tries.length} tries` : ''}${e.between > 0 ? ` with ${e.between} ticks of waits or other legs between` : ''}`;
    const figure = ref.length > 0 ? legFigure(e.leg, ref, e.from, e.to) : null;
    const over = figure === null ? 0 : ticks - figure.ticks;
    const slow = figure !== null && far(ticks, figure.ticks);
    if (trouble === null && !slow) return null;
    const made = (from: Mark, to: Mark) => ref.length === 0 || legFigure(e.leg, ref, from, to).ticks >= 1;
    // an earlier try's XP is no credit for one that ended short with none
    const idle = trouble !== null && !made(e.last, e.to);
    const before = e.starts.slice(0, -1).findLast(m => m !== null) ?? e.from;
    /** An earlier try with this trouble that made none either: it has said so. */
    const saidIdle = e.tries.slice(0, -1).some((t, i) => {
        const [from, to] = [e.starts[i], e.starts[i + 1]];
        return t.trouble === trouble && !!from && !!to && !made(from, to);
    });
    const isPlanned = trouble?.startsWith(PLANNED) ?? false;
    // the same trouble again is said once more, by the try that takes the leg over its figure, the one that makes no XP where the
    // try just before it did, or the first that makes none at all (a refill may lie between); a death every time
    if (
        trouble !== null &&
        !/^(died|deaths)\b/.test(trouble) &&
        !(idle && (made(before, e.last) || (!saidIdle && !isPlanned))) &&
        e.tries.slice(0, -1).some(t => t.trouble === trouble)
    ) {
        const then = ref.length > 0 ? legFigure(e.leg, ref, e.from, e.last).ticks : 0;
        if (!slow || far(ticks - totalOf(each.at(-1)!), then)) return null;
    }
    const head = `${e.leg} ${trouble === null ? 'done' : 'ENDED SHORT'}: ${ticks} ticks${tries}${figure === null ? ', no figure for it' : figure.ticks < 1 ? ', none of its XP made' : `, figure ${Math.round(figure.ticks)}${idle ? ', none of its XP made this time' : ''}`}`;
    const why = trouble === null ? '' : `; ${trouble}`;
    // the run that did it best, as far as its parts are known, for the XP made here
    const best = ref
        .filter(p => p.parts)
        .map(p => ({ p, share: legFigure(e.leg, [p], e.from, e.to).ticks / p.ticks }))
        .toSorted((a, b) => a.p.ticks * a.share - b.p.ticks * b.share)[0];
    // with no XP there is no share of the best run to hold it to
    if (!slow || !best || figure.ticks < 1) return `${head}${why}`;
    const more = PARTS.map(k => ({ k, n: Math.round(parts[k] - best.p.parts![k] * best.share) }))
        .filter(d => Math.abs(d.n) >= 0.1 * over)
        .toSorted((a, b) => b.n - a.n);
    return `${head}${why}; against ${best.p.run} (${Math.round(best.p.ticks * best.share)}): ${more.map(d => `${NAMES[d.k]} ${signed(d.n)}`).join(', ')}`;
}
