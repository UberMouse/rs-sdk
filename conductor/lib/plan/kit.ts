// What a plan needs and fetches: the needs counts (needLabel, shortNeeds, shortBankNeeds) and the kit (fetchKit's bank run and inventory rebase, keepKit for a bank phase's params).
import type { BotWorldState } from '../../../sdk/types';
// The one task the engine runs itself: the plan's `kit` is fetched by a `bank` run (see fetchKit).
import bankTask from '../../tasks/bank';
import { executeTask } from '../engine';
import { inventoryCounts } from '../run-ledger';
import type { TaskResult } from '../task';
import { heldCount } from '../items';
import { exactName } from '../util';
import type { Phase, PlanDef, PlanNeed, PlanResult, PlanView } from '../plan';
import { finish } from './result';
import {
    bankRecord,
    closeRun,
    emitPhaseEnd,
    observe,
    phaseEndTick,
    phaseOptions,
    phaseStartAt,
    type PlanRun,
} from './run';
import { pattern } from './view';

/** The name of the bank run that resolves `PlanDef.kit`, in the plan's events. */
const KIT_PHASE = 'kit';

/** What a need is called in the start event and the failure reason: its label, else its name or pattern source. */
export const needLabel = (n: PlanNeed): string => n.label ?? (typeof n.item === 'string' ? n.item : n.item.source);

/** The needs a state is short of, as `N Label (held H)` phrases. */
export function shortNeeds(s: BotWorldState, needs: PlanNeed[]): string[] {
    const out: string[] = [];
    for (const n of needs) {
        const want = n.count ?? 1;
        const held = heldCount(s, pattern(n.item));
        if (held < want) out.push(`${want} ${needLabel(n)} (held ${held})`);
    }
    return out;
}

/**
 * The bank needs a state and a bank record are short of, as `N Label (held H, bank B)` phrases: a need counts the pack,
 * what is worn and the bank, so an item withdrawn since the bank was read still counts. Limitation: the bank record is
 * the last list seen open, so items withdrawn in the last open tick count in both held and bank, and a count-based need
 * can pass when slightly short; a single-item need is exact.
 */
export function shortBankNeeds(s: BotWorldState, bank: ReadonlyMap<string, number>, needs: PlanNeed[]): string[] {
    const out: string[] = [];
    for (const n of needs) {
        const want = n.count ?? 1;
        const re = pattern(n.item);
        const held = heldCount(s, re);
        let banked = 0;
        for (const [name, count] of bank) if (re.test(name)) banked += count;
        if (held + banked < want) out.push(`${want} ${needLabel(n)} (held ${held}, bank ${banked})`);
    }
    return out;
}

/** `chosen`'s params; a `bank` phase's `depositAllExcept` gets the exact names of the pack's kit items appended (see `PlanDef.kit`). */
export function keepKit(def: PlanDef, chosen: Phase, s: BotWorldState, v: PlanView): unknown {
    const params = typeof chosen.params === 'function' ? (chosen.params as (v: PlanView) => unknown)(v) : chosen.params;
    const given = (params as { depositAllExcept?: unknown } | null)?.depositAllExcept;
    if (!def.kit?.length || chosen.task.name !== 'bank' || !Array.isArray(given)) return params;
    const res = def.kit.map(k => pattern(k.item));
    const names = new Set(s.inventory.filter(i => res.some(re => re.test(i.name))).map(i => i.name));
    return { ...(params as object), depositAllExcept: [...given, ...names] };
}

/**
 * The items a kit run must not deposit to make room: the plan's `needs` and every name in a phase's `depositAllExcept` (or its `keeps`, for computed params)
 * (a resumed start holds the food and stock those phases keep).
 */
function keptNames(def: PlanDef): string[] {
    const listed = def.phases.flatMap(p => {
        const given = (p.params as { depositAllExcept?: unknown } | null)?.depositAllExcept;
        const names = Array.isArray(given) ? given.filter((n): n is string => typeof n === 'string') : [];
        return [...names, ...(p.keeps ?? [])];
    });
    return [
        ...new Set([...(def.needs ?? []).map(n => pattern(n.item).source), ...listed.map(n => exactName(n).source)]),
    ];
}

/**
 * The kit entries the start is short of, as `{ label, optional }`: the entry's `shortNeeds` phrase, marked `(optional)` for an optional one.
 */
function shortKit(run: PlanRun): { label: string; optional: boolean }[] {
    const kit = run.def.kit ?? [];
    return kit.flatMap(k => {
        const [label] = shortNeeds(run.first, [k]);
        return label === undefined
            ? []
            : [{ label: k.optional ? `${label} (optional)` : label, optional: k.optional === true }];
    });
}

/**
 * Whether the kit needs a bank run: a required entry is short, or an optional one is short and the bank might hold it
 * (the bank record is unknown, or has a row matching the entry).
 */
function kitNeedsBank(run: PlanRun): boolean {
    const bank = bankRecord(run);
    const short = (run.def.kit ?? []).filter(k => shortNeeds(run.first, [k]).length > 0);
    return short.some(k => {
        if (k.optional !== true || !bank) return true;
        const re = pattern(k.item);
        return Object.keys(bank).some(name => re.test(name));
    });
}

/**
 * Runs the `bank` task for the plan's kit (`PlanDef.kit`) as a phase run of its own, outside the phase summaries.
 * Returns the plan's end when it fails, else null.
 */
async function resolveKit(run: PlanRun): Promise<PlanResult | null> {
    const { def, opts, first } = run;
    const kit = def.kit ?? [];
    const kitParams = {
        kit: kit.map(k => ({ item: pattern(k.item).source, count: k.count ?? 1, optional: k.optional === true })),
        keep: keptNames(def),
    };
    // Not `phase()`: plan/* import only types from ../plan, so a value import would be a cycle; keep this literal in step with what `phase()` builds.
    const kitPhase: Phase = { name: KIT_PHASE, task: bankTask, params: kitParams };
    const index = run.loops++;
    const bank = bankRecord(run) ?? undefined;
    const phaseRun = opts.newPhaseRun(kitPhase, index, bank && { bank });
    run.say(
        `kit: fetching ${shortKit(run)
            .map(k => k.label)
            .join(', ')} from the bank`,
    );
    const startTick = (run.seen ?? first).tick;
    run.emit({
        type: 'phase-start',
        phase: KIT_PHASE,
        index,
        runId: phaseRun.runId,
        logFile: phaseRun.logFile,
        ...phaseStartAt(run.seen ?? first),
    });
    const flight = {
        phase: KIT_PHASE,
        run: phaseRun,
        startedAt: run.now(),
        startTick,
        xpAtStart: Object.fromEntries(first.skills.map(k => [k.name, k.experience])),
        result: null as TaskResult | null,
    };
    run.inFlight = flight;
    let result: TaskResult;
    try {
        result = await executeTask(bankTask, phaseOptions(run, phaseRun, kitParams, bank, { now: run.now }));
        flight.result = result;
    } finally {
        await closeRun(run, KIT_PHASE, phaseRun);
    }
    run.inFlight = null;
    run.screenshots.push(...result.screenshots);
    emitPhaseEnd(run, KIT_PHASE, phaseRun, result, startTick);
    run.kitTicks += phaseEndTick(run, startTick) - startTick;
    if (result.status === 'done') return null;
    return finish(run, result.status === 'error' ? 'error' : 'failed', `plan kit: ${result.reason}`, 'plan-kit');
}

/**
 * The kit before the needs: when the plan's start is short of a kit item, fetches it (see resolveKit) and rebases the
 * ledger's inventory on the state after, so the result's inventoryDelta does not count kit items as gained. Returns
 * the state the plan starts from, or the plan's end when the fetch failed.
 */
export async function fetchKit(run: PlanRun): Promise<{ started: BotWorldState } | { end: PlanResult }> {
    const { def, first } = run;
    if (!(def.kit?.length && kitNeedsBank(run))) return { started: first };
    const failure = await resolveKit(run);
    if (failure) return { end: failure };
    const started = observe(run, run.opts.state());
    run.ledger.invBefore = inventoryCounts(started);
    return { started };
}
