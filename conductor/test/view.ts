// What a plan does next on a scripted world, for the tests of plans/: `viewOf(plan, world, past)` is the view the runner
// builds (lib/plan/view.ts), so a predicate that reads anything of it can be asked, and `next` picks as the runner does after a phase that ended well.
//
//   const at = world().player({ at: BANK }).levels({ Smithing: 60 }, 90).pack({ Coins: 400, Swordfish: 3 });
//   const v = viewOf(plan, at, { ran: ['supplies'], bank: { Coal: 0 }, last: 'supplies' });
//   expect(next(plan, v)).toBe('smelt');
//   expect(paramsOf(plan, 'smelt', v)).toMatchObject({ max: 60 });
//
// Use it and not an object cast to PlanView: a cast one answers only what its author thought of, and goes on answering it
// after the plan or the view has changed.
import type { BotWorldState } from '../../sdk/types';
import type { PhaseSummary, PlanDef, PlanView } from '../lib/plan';
import { planView, type PlanViewContext } from '../lib/plan/view';
import type { World } from './world';

/** A phase's summary after `done` runs that ended done and `failed` that did not. */
export const ended = (done: number, failed = 0): Pick<PhaseSummary, 'runs' | 'statuses'> => ({
    runs: done + failed,
    statuses: { ...(done && { done }), ...(failed && { failed }) },
});

/** What the plan's run has done and seen before now: nothing, unless said. */
export interface Past extends Partial<Pick<PlanViewContext, 'purse' | 'shelves' | 'slayer' | 'thefts' | 'waitsOut'>> {
    /** The phases that ended done: once each, or how often. */
    ran?: readonly string[] | Record<string, number>;
    /** The phases that failed: once each, or how often. */
    failed?: readonly string[] | Record<string, number>;
    /** The phase before this one: a name when it ended done, else its whole result. */
    last?: string | PlanView['last'];
    /** The bank as last seen open; not seen yet when absent or null. An item not named is not in it. */
    bank?: Record<string, number> | null;
    /** What the phases' `counts` have named: once each, or how often. */
    counted?: readonly string[] | Record<string, number>;
    /** The text of every quest journal, read a tick ago; not read yet when absent. */
    journal?: string;
}

const tally = (of: readonly string[] | Record<string, number> = {}): Record<string, number> =>
    Array.isArray(of) ? Object.fromEntries(of.map(name => [name, 1])) : (of as Record<string, number>);

export function viewOf(plan: PlanDef, at: World | BotWorldState, past: Past = {}): PlanView {
    const { ran, failed, last = null, bank, counted, journal, slayer, ...rest } = past;
    const [done, not] = [tally(ran), tally(failed)];
    const names = new Set(plan.phases.map(p => p.name));
    for (const name of [...Object.keys(done), ...Object.keys(not)])
        if (!names.has(name)) throw new Error(`plan "${plan.name}" has no phase "${name}"`);
    return planView('build' in at ? at.build() : at, {
        ...rest,
        def: plan,
        summaries: new Map([...names].map(name => [name, ended(done[name] ?? 0, not[name] ?? 0)])),
        last: typeof last === 'string' ? { phase: last, status: 'done', reason: '' } : last,
        bank: bank ? new Map(Object.entries(bank)) : null,
        counted: new Map(Object.entries(tally(counted))),
        journal: { text: () => journal, age: () => (journal === undefined ? undefined : 1) },
        slayer,
    });
}

/**
 * The phases that could run on `v`, in the plan's order. The runner takes the first (lib/plan/select.ts), but for the one
 * that failed last: that sits a selection out (`skip` in lib/plan/rails.ts), which is not worked out here, whatever
 * `Past.failed` and `Past.last` say.
 */
export const open = (plan: PlanDef, v: PlanView): string[] =>
    plan.phases.filter(p => (!p.when || p.when(v)) && !p.until?.(v)).map(p => p.name);

/** The first of `open`: what the runner would start on `v`, if it did not fail last; undefined when none can run. */
export const next = (plan: PlanDef, v: PlanView): string | undefined => open(plan, v)[0];

export function phaseOf(plan: PlanDef, name: string): PlanDef['phases'][number] {
    const phase = plan.phases.find(p => p.name === name);
    if (!phase) throw new Error(`plan "${plan.name}" has no phase "${name}"`);
    return phase;
}

/** The params phase `name` would run with on `v`, as the plan writes them. */
export function paramsOf(plan: PlanDef, name: string, v: PlanView): Record<string, unknown> {
    const { params } = phaseOf(plan, name);
    return (typeof params === 'function' ? params(v) : params) as Record<string, unknown>;
}
