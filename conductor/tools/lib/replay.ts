// Re-runs task code against a recorded run (core/drivers/recording.ts) with the run's own inputs,
// and reports the first command that differs from the recording.
import { type Divergence, ReplayDriver } from '../../core/drivers/replay';
import type { Recording } from '../../core/drivers/recording';
import { executeTask } from '../../lib/engine';
import { handedOverAfter } from '../../lib/engine/finish';
import { inPeril } from '../../lib/exposure';
import type { TaskResult } from '../../lib/task';

export interface ReplayReport {
    divergence: Divergence | null;
    /** Commands sent as the recording sent them, before any divergence. */
    matched: number;
    /** The tick the replay reached. */
    tick: number;
    /** The recording ended without a result (killed or crashed) and the replay ran to its end. */
    exhausted: boolean;
    /** How the recorded run ended; null for a recording without a result. */
    recorded: { status: string; reason: string } | null;
    /** The replayed run's result; only meaningful up to a divergence. */
    replayed: TaskResult;
}

/** Whether a plan took over the fight a recorded run ended in, if it ended in one: a wait for it shows in the reason. */
export const handedOver = (end: { status: string; reason: string } | undefined): boolean =>
    end?.status === 'done' && !/fight settled in|still in combat after/.test(end.reason);

/** Ticks into its wait a recorded run's fight was taken by the plan; 0: at once. */
const takenAfter = (reason: string): number =>
    Number(new RegExp(`${handedOverAfter('(\\d+)')}$`).exec(reason)?.[1] ?? 0);

/** Runs `def` (the current code of the recorded task, or a variant) on `recording`. */
export async function replayRun(
    recording: Recording,
    def: Parameters<typeof executeTask>[0],
    opts: { print?: (line: string) => void } = {},
): Promise<ReplayReport> {
    const { run } = recording.header;
    const driver = new ReplayDriver(recording);
    // A run an external stop ended (a plan phase's `until`) stops again on the same call of its
    // externalStop, rather than running on past the end of its recording. Until a divergence the
    // replay makes the same checks in the same order, so the calls line up one for one.
    const stop = recording.records.find(r => r.k === 'stop');
    const end = recording.records.findLast(r => r.k === 'end');
    let externalChecks = 0;
    let replayed: TaskResult;
    try {
        replayed = await executeTask(def, {
            driver,
            sinks: driver.sinks(opts.print),
            botName: run.bot,
            runId: run.runId,
            logFile: run.logFile,
            rawParams: run.params,
            stops: run.stops,
            ...(run.progressEveryMs !== undefined && { progressEveryMs: run.progressEveryMs }),
            ...(run.partOf !== undefined && { partOf: run.partOf }),
            ...(run.bank && { bank: run.bank }),
            ...(run.carry && { carry: run.carry }),
            ...(run.walkSpells && { walkSpells: run.walkSpells === true ? { keep: {} } : run.walkSpells }),
            ...(run.ways && { ways: run.ways }),
            ...(run.owedPrayers && { owedPrayers: run.owedPrayers }),
            ...(run.prayersGoOn && { prayersGoOn: true }),
            // Judged by the states alone: what the process saw before the run is not in the recording.
            ...(run.unsafeEnd && {
                unsafeEnd: s => (!run.prayersGoOn || (!!stop && externalChecks >= stop.check)) && inPeril(s),
            }),
            ...(run.runStart && { runStart: { pending: true } }),
            handsOver: (_, waited) => handedOver(end) && waited >= takenAfter(end!.reason),
            ...(stop && {
                externalStop: () => {
                    if (++externalChecks < stop.check) return null;
                    return stop.code === undefined ? stop.reason : { reason: stop.reason, code: stop.code };
                },
            }),
        });
    } finally {
        driver.close();
    }
    return {
        divergence: driver.divergence,
        matched: driver.matched,
        tick: driver.tick,
        exhausted: driver.exhausted,
        recorded: end ? { status: end.status, reason: end.reason } : null,
        replayed,
    };
}
