// One phase run, from its start event to its closed log: what runPlan does for each phase it chooses, and kit.ts for the
// bank run that fetches the kit.
import { Ran } from '../ran';
import type { BotWorldState } from '../../../sdk/types';
import type { Driver } from '../../core/interpret';
import { watchBank } from '../bank-memory';
import type { ExecuteOptions } from '../engine/run';
import { executeTask } from '../engine';
import type { OnFailDecision, Phase } from '../plan';
import type { TaskResult } from '../task';
import { errMessage } from '../util';
import type { WalkSpells } from '../../actions/context';
import { ask, bankRecord, type InFlight, observe, phaseEndTick, type PhaseRun, type PlanRun } from './run';
import { viewOf } from './view';

/** What a phase run starts from. */
export interface PhaseStart {
    /** Asked once, before the run opens (its recording holds them); a throw ends the run once it is open, so that it has a log. */
    params: () => unknown;
    state: BotWorldState;
    /** The clock when it started; read once the run is open when absent. */
    at?: number;
}

/** A phase run that has its result: the tick it started at, and its close done. */
export interface FinishedRun {
    phaseRun: PhaseRun;
    result: TaskResult;
    startTick: number;
}

type PhaseExtra = Pick<
    ExecuteOptions,
    'now' | 'externalStop' | 'handsOver' | 'carry' | 'ways' | 'prayersGoOn' | 'unsafeEnd'
>;

/**
 * Runs `phase` as the plan's next phase run and closes it. While it runs it is `run.inFlight`, and it stays so until
 * the caller has added it up: a kill in between counts it.
 */
export async function runPhase(run: PlanRun, phase: Phase, start: PhaseStart, extra: PhaseExtra): Promise<FinishedRun> {
    const { state } = start;
    const index = run.loops++;
    // The bank as last seen open, for the phase's walks to plan a detour on (ExecuteOptions.bank).
    const bank = bankRecord(run) ?? undefined;
    const walkSpells = walkSpellsOf(run, phase, state);
    const ways = extra.ways ?? run.def.ways;
    const { owedPrayers } = run;
    const owed = owedPrayers.length > 0 && { owedPrayers };
    const given = paramsOf(start);
    const phaseRun = run.opts.newPhaseRun(phase, index, {
        ...('params' in given && { params: given.params }),
        ...(bank && { bank }),
        ...(walkSpells && { walkSpells }),
        ...(ways && { ways }),
        ...owed,
        ...(extra.prayersGoOn !== false && { prayersGoOn: true }),
    });
    // Names the phase's own log while it runs; phase-end alone would leave a live viewer guessing.
    run.emit({
        type: 'phase-start',
        phase: phase.name,
        index,
        runId: phaseRun.runId,
        logFile: phaseRun.logFile,
        // The tick and tile it starts at: what the watchdog's detour signal measures its leg from (lib/detour.ts).
        tick: state.tick,
        ...(state.player && {
            pos: { x: state.player.worldX, z: state.player.worldZ, level: state.player.level },
        }),
    });
    const ran = phaseRun.ran ?? new Ran();
    const flight: InFlight = {
        phase: phase.name,
        run: phaseRun,
        startedAt: start.at ?? run.now(),
        startTick: state.tick,
        xpAtStart: Object.fromEntries(state.skills.map(k => [k.name, k.experience])),
        ran,
        result: null,
    };
    run.inFlight = flight;
    run.gains.at = `${run.def.name}/${phase.name}`;
    run.gains.waiting = phase.task.waits === true;
    try {
        if ('threw' in given) throw given.threw;
        if (phase.forgetsPace) run.pace.forget();
        run.pace.begin(phase.pace && ask(phase, 'pace', () => phase.pace!(viewOf(run, state))));
        const result = await executeTask(
            phase.task,
            executeOptions(
                run,
                phaseRun,
                given.params,
                { ran, ...(bank && { bank }), ...(walkSpells && { walkSpells }), ...owed },
                extra,
            ),
        );
        flight.result = result;
        run.owedPrayers = result.prayersOwed ?? [];
        run.pace.end(result);
        return { phaseRun, result, startTick: state.tick };
    } finally {
        run.gains.waiting = false;
        run.pace.begin(undefined);
        await close(run, phase.name, phaseRun);
    }
}

/** What the phase's task is to be given, or what working that out threw. */
function paramsOf(start: PhaseStart): { params: unknown } | { threw: unknown } {
    try {
        return { params: start.params() };
    } catch (e) {
        return { threw: e };
    }
}

/** The leave `phase`'s walks have to cast a teleport: the plan's, with the runes it keeps counted now. */
function walkSpellsOf(run: PlanRun, phase: Phase, state: BotWorldState): WalkSpells | undefined {
    if (!run.def.spells || phase.spells === false) return undefined;
    const keep: Record<string, number> = {};
    for (const kept of run.def.spells.keep ?? [])
        for (const [rune, n] of Object.entries(kept(viewOf(run, state)))) keep[rune] = (keep[rune] ?? 0) + n;
    return { keep };
}

/** What every phase run's executeTask gets; `extra` is what differs (the clock, the external stop, the carried item actions). */
function executeOptions(
    run: PlanRun,
    phaseRun: PhaseRun,
    rawParams: unknown,
    inputs: Pick<ExecuteOptions, 'bank' | 'walkSpells' | 'ran' | 'owedPrayers'>,
    extra: PhaseExtra,
): ExecuteOptions {
    const { botName, runId, tickRate, pathfinder } = run.opts;
    // The phase's driver, with every state it hands out observed for the bank, journal and Slayer memories, and every
    // send for the way out of a bank.
    const watched = (d: Driver): Driver => ({
        ...watchBank(d, { ...run.bankSeen, observe: s => observe(run, s) }),
        send: action => {
            run.walkOuts.sent(action, run.seen?.player ?? null);
            return d.send(action);
        },
    });
    return {
        driver: watched(phaseRun.driver),
        sinks: phaseRun.sinks,
        botName,
        runId: phaseRun.runId,
        logFile: phaseRun.logFile,
        ...(run.opts.runStart && { runStart: run.opts.runStart }),
        rawParams,
        stops: [],
        partOf: runId,
        ...(tickRate && { tickRate }),
        ...(run.def.ways && { ways: run.def.ways }),
        prayersGoOn: true,
        ...extra,
        ...(pathfinder && { pathfinder }),
        ...inputs,
    };
}

/** Closes a phase run. Never throws: a failed close is logged, so it can't replace the run's outcome or its error. */
async function close(run: PlanRun, name: string, phaseRun: PhaseRun): Promise<void> {
    try {
        await phaseRun.close?.();
    } catch (e) {
        run.emit({ type: 'close-error', phase: name, runId: phaseRun.runId, message: errMessage(e) });
        run.say(`phase ${name}: closing run ${phaseRun.runId} threw: ${errMessage(e)}`);
    }
}

/** Ends a phase run the plan keeps out of its summaries (an escape, the kit, a slot, a prayer): its counts and screenshots are the plan's. */
export function endApart(run: PlanRun, name: string, ended: FinishedRun): void {
    run.inFlight = null;
    run.ran.addAll(ended.result.ran);
    run.screenshots.push(...ended.result.screenshots);
    emitPhaseEnd(run, name, ended);
}

/** The phase-end event of a run (per run, so a viewer can rate a phase while the plan runs). */
export function emitPhaseEnd(
    run: PlanRun,
    name: string,
    { phaseRun, result, startTick }: FinishedRun,
    onFail?: OnFailDecision,
): void {
    const endTick = phaseEndTick(run, startTick);
    run.emit({
        type: 'phase-end',
        phase: name,
        runId: phaseRun.runId,
        status: result.status,
        reason: result.reason,
        durationMs: result.durationMs,
        // Game ticks, which the wall clock above is not (a VM suspend stretches it): lib/time-share.ts counts these.
        ticks: endTick - startTick,
        tick: endTick,
        xpGained: result.xpGained,
        ...(onFail && { onFail }),
    });
}
