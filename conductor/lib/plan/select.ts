// Which phase runs next: the first, in plan order, whose `when` holds and whose `until` does not.
import type { BotWorldState } from '../../../sdk/types';
import type { Phase, PhaseSummary, PlanView } from '../plan';
import { inventoryCounts } from '../run-ledger';
import { errMessage } from '../util';
import { ask, bankRecord, type PlanRun } from './run';
import { type Reads, recordReads } from './view';

export interface Selection {
    phase: Phase;
    summary: PhaseSummary;
}

/**
 * The phase to run on `v`, or null when none applies; `skip` names one that sits this selection out. Logs the `select`
 * event: what each phase answered, in plan order up to the one chosen, and what its predicates read. `planReads` is what
 * the plan's own `until` read, when it has one.
 */
export function selectPhase(
    run: PlanRun,
    s: BotWorldState,
    v: PlanView,
    skip: string | null,
    planReads: Reads,
): Selection | null {
    const { def } = run;
    const checks: Record<string, string> = {};
    const reads: Record<string, Reads> = {};
    const answer = (p: Phase): string => {
        const { when, until } = p;
        if (p.name === skip) return 'skipped: failed last';
        const read: Reads = {};
        const rv = recordReads(v, read);
        try {
            if (when && !ask(p, 'when', () => when(rv))) return 'when false';
            if (until && ask(p, 'until', () => until(rv))) return 'until holds';
            return 'chosen';
        } finally {
            if (Object.keys(read).length) reads[p.name] = read;
        }
    };
    const chosen = run.entries.find(({ phase }) => (checks[phase.name] = answer(phase)) === 'chosen') ?? null;
    run.emit({
        type: 'select',
        phase: chosen?.phase.name ?? null,
        checks,
        reads,
        ...(def.until && { planReads }),
        ...progressOf(run, v),
        last: run.last,
        inventory: inventoryCounts(s),
        free: v.free,
        bank: bankRecord(run),
    });
    return chosen;
}

/** The plan's `progress`, for the log. A throwing one is the watchdog's signal lost, not the plan's problem: null. */
function progressOf({ def }: PlanRun, v: PlanView): { progress?: string | number | null; progressError?: string } {
    if (!def.progress) return {};
    try {
        return { progress: def.progress(v) };
    } catch (e) {
        return { progress: null, progressError: errMessage(e) };
    }
}
