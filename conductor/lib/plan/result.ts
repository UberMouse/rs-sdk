// A plan run's PlanResult: the phase summaries (tally), the result built from the run so far, finish (settle, emit, log) and the result of a plan killed from outside.
import { Ran } from '../ran';
import { countsDelta, endWorld, gainsSince } from '../run-ledger';
import { inDanger } from '../interrupts';
import { rateForResult, tickRateFields } from '../tick-rate';
import { eatLineOf, type TaskStatus } from '../task';
import { xpGainedSince } from '../util';
import type { PhaseRunRef, PhaseSummary, PlanEndCode, PlanResult } from '../plan';
import type { FinishedRun } from './phase-run';
import { phaseEndTick, type PlanEnd, type PlanRun, stateOrNull } from './run';
import { mayLogOut } from './counter';
import { KIT_SHOP_PHASE } from './kit';
import { settleXp } from './settle';
import { addRun as addShare, emptyShare, resultOf } from '../time-share';

/** Phase runs `PlanResult.recent` keeps. */
const RECENT_RUNS = 3;

/** Adds one phase run, ended as `ref` says, to its phase's summary and to `recent`. */
function tally(
    summary: PhaseSummary,
    recent: PhaseRunRef[],
    ref: PhaseRunRef,
    durationMs: number,
    xpGained: Record<string, number>,
    ticks: number,
): void {
    summary.runs++;
    summary.ticks += ticks;
    addShare(summary.timeShare, { task: summary.task, status: ref.status, xpGained, ticks });
    summary.statuses[ref.status] = (summary.statuses[ref.status] ?? 0) + 1;
    summary.durationMs += durationMs;
    for (const [skill, xp] of Object.entries(xpGained)) summary.xpGained[skill] = (summary.xpGained[skill] ?? 0) + xp;
    summary.lastReason = ref.reason;
    recent.push(ref);
    if (recent.length > RECENT_RUNS) recent.shift();
}

/** Adds a finished phase run to the plan: its phase's summary, the recent runs, the screenshots; no run is in flight now. */
export function addRun(run: PlanRun, summary: PhaseSummary, { phaseRun, result, startTick }: FinishedRun): void {
    tally(
        summary,
        run.recent,
        {
            phase: summary.phase,
            runId: phaseRun.runId,
            logFile: phaseRun.logFile,
            status: result.status,
            reason: result.reason,
            ...(result.warnings && result.warnings.length > 0 && { warnings: result.warnings }),
        },
        result.durationMs,
        result.xpGained,
        phaseEndTick(run, startTick) - startTick,
    );
    run.inFlight = null;
    run.ran.addAll(result.ran);
    run.screenshots.push(...result.screenshots);
    run.lastPhase = summary.phase;
    run.eatBelow = eatLineOf(result) ?? run.eatBelow;
}

/** The plan's time share: its phase runs' kinds, the kit fetch as bank time, the ticks no phase run covers as idle. */
function timeShareOf(run: PlanRun, phases: readonly PhaseSummary[]) {
    const share = emptyShare();
    let covered = run.kitTicks;
    share.bank += run.kitTicks;
    for (const p of phases) {
        covered += p.ticks;
        for (const k of Object.keys(share) as (keyof typeof share)[]) share[k] += p.timeShare[k];
    }
    return resultOf(share, run.planTicks - covered);
}

/** The plan's result from its runs so far (by default the ones added up) and the world now. */
function build(
    run: PlanRun,
    status: TaskStatus,
    reason: string,
    code: PlanEndCode | undefined,
    runs: { phases: PhaseSummary[]; recent: PhaseRunRef[]; lastStep: string | null } = {
        phases: [...run.summaries.values()],
        recent: run.recent,
        lastStep: run.lastPhase,
    },
): PlanResult {
    const s = stateOrNull(run) ?? run.seen ?? run.first;
    const { bankFirst } = run;
    const bankLast = run.bankSeen.counts();
    const warnings = [...run.warnings];
    const { teleportsLeftOut } = run;
    if (teleportsLeftOut) warnings.push(`${teleportsLeftOut} walks left a better teleport out for want of runes`);
    const ran = new Ran();
    ran.addAll(run.ran.report());
    if (run.inFlight) ran.addAll(run.inFlight.ran.report());
    const stepRuns: Record<string, number> = {};
    for (const sum of runs.phases) if (sum.runs) stepRuns[sum.phase] = sum.runs;
    return {
        task: `plan:${run.def.name}`,
        bot: run.opts.botName,
        runId: run.opts.runId,
        ...tickRateFields(run.opts.tickRate?.get()),
        status,
        reason,
        ...(code && { code }),
        params: run.params,
        durationMs: (run.endedAt ?? run.now()) - run.startedAt,
        loops: run.loops,
        stepRuns,
        lastStep: runs.lastStep,
        ...(run.eatBelow !== undefined && { eatBelow: run.eatBelow }),
        ...gainsSince(run.ledger, s),
        ...(bankFirst &&
            bankLast && { bankDelta: countsDelta(Object.fromEntries(bankFirst), Object.fromEntries(bankLast)) }),
        ...endWorld(s),
        ...(teleportsLeftOut && { diagnostics: { teleportsLeftOut } }),
        ...(warnings.length && { warnings }),
        screenshots: run.screenshots,
        logFile: run.opts.logFile,
        ran: ran.report(),
        phases: runs.phases,
        recent: runs.recent,
        timeShare: timeShareOf(run, runs.phases),
        // A plan that ends done on a phase run holding its dialog hands it on like that run would. Any other
        // status has no later phase to answer the dialog, so the epilogue must be free to defend the bot.
        ...(run.holdsDialog && status === 'done' && { holdsDialog: true as const }),
        ...(run.prayersKept.length > 0 && { prayersKept: run.prayersKept }),
    };
}

/** Ends the plan: its clock stops, a plan that ended done settles its XP, and its result is emitted and logged. */
export async function finish(
    run: PlanRun,
    { status, reason, code, phase, ranOut, deadEnd }: PlanEnd,
): Promise<PlanResult> {
    // The plan's duration is up to its end; the settle's ticks are not the plan's work.
    run.endedAt = run.now();
    if (status === 'done') await settleXp(run);
    // As a task's (lib/engine.ts): a failed plan that leaves the bot in danger does not wait for the measurement.
    const s = stateOrNull(run);
    const rate = await rateForResult(run.opts.tickRate, status !== 'done' && !!s && inDanger(s));
    run.rateLog.note();
    // a phase's own failure ends the plan for want of its own purchase alone, and the kit's is no phase of it
    const lastLacks = run.soldOut.get(code === 'plan-kit' ? KIT_SHOP_PHASE : (run.lastPhase ?? '')) ?? [];
    const outOfWork = ranOut || code === 'plan-idle' || code === 'no-phase';
    // out of work under no name, a line that earlier phase could do without is not what it ended for
    const needed = [...run.soldOut].flatMap(([p, lacks]) =>
        outOfWork && !deadEnd && p !== run.lastPhase ? lacks.filter(l => !l.optional) : lacks,
    );
    const wants = status === 'done' || outOfWork ? needed : lastLacks;
    const soldOut = code === 'died' || !mayLogOut(run) ? [] : wants;
    const result: PlanResult = {
        ...build(run, status, reason, code),
        ...tickRateFields(rate),
        ...(phase && { failedPhase: phase }),
        ...(ranOut && { ranOut }),
        ...(deadEnd && { deadEnd }),
        ...(soldOut.length && { soldOut }),
        ...(soldOut.length && run.bought.size && { bought: Object.fromEntries(run.bought) }),
        ...(soldOut.length && lastLacks.length && { atCounter: true as const }),
    };
    run.emit({ type: 'result', ...result });
    run.say(`${status}: ${reason}`);
    return result;
}

/**
 * The plan so far as a result ending `error` with `reason`, the phase run in progress counted as one that ended so
 * (RunPlanOptions.onKillable). Copies, so a kill's result leaves the plan's own totals as they were.
 */
export function killedResult(run: PlanRun, reason: string): PlanResult {
    const phases = run.entries.map(({ summary }) => ({
        ...summary,
        statuses: { ...summary.statuses },
        timeShare: { ...summary.timeShare },
        xpGained: { ...summary.xpGained },
    }));
    const runs = [...run.recent];
    const f = run.inFlight;
    if (!f) return build(run, 'error', reason, undefined, { phases, recent: runs, lastStep: run.lastPhase });
    const own = f.result;
    const summary = phases.find(p => p.phase === f.phase);
    if (summary)
        tally(
            summary,
            runs,
            {
                phase: f.phase,
                runId: f.run.runId,
                logFile: f.run.logFile,
                status: own?.status ?? 'error',
                reason: own?.reason ?? reason,
            },
            own?.durationMs ?? run.now() - f.startedAt,
            own?.xpGained ?? xpGainedSince(stateOrNull(run) ?? run.seen ?? run.first, f.xpAtStart),
            phaseEndTick(run, f.startTick) - f.startTick,
        );
    return build(run, 'error', reason, undefined, { phases, recent: runs, lastStep: f.phase });
}
