// One plan run on the live client, as run-task.ts runs it: the plan log (with a copy of the plan file and its lint
// warnings), the live watchdog, a task run per phase, the epilogue and the floor check. `--plan` runs one; `--route`
// runs one per leg in the same connection. Kept out of the CLI's process handling so a test can drive it.
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BotSDK } from '../../sdk/index';
import type { BotWorldState } from '../../sdk/types';
import { nextPinned, pinOf } from '../core/drivers/live';
import { accountOf, NO_ACCOUNT } from './account';
import { processAwakeClock } from './awake-clock';
import { legEstimator } from './detour';
import type { RunStart } from './engine/run';
import type { SafeTracker } from './epilogue/safe-spot';
import { floorCheck } from './floor-check';
import { methodRateOf } from './method-rate';
import { type LiveWatchdog, startLiveWatchdog } from './live-watchdog';
import type { CrowdFeed } from './crowd-feed';
import type { GainWatch } from './gain-watch';
import type { PaceStore } from './pace-record';
import { shelvesOf } from './shelf-memory';
import { theftsOf } from './theft-memory';
import { type PlanDef, type PlanResult, type PlanView, type Predicate } from './plan';
import { runPlan } from './plan/runner';
import { planWarnings } from './plan-warnings';
import { type LiveRun, openLiveRun, openRunLog, type RunLog, sourceEvent } from './run-cli';
import type { RouteTag } from './runs';
import { runScreenshot } from './screenshot';
import type { StopCondition } from './stop';
import type { TaskResult } from './task';
import type { TickRateSource } from './tick-rate';
import { fileStamp } from './util';

/** How long the plan waits for a tick between two phases before it goes on from the last state. */
const NEXT_TICK_MS = 6_000;

/** What a plan run has open while it goes, for the signal path and the awake clock: each set as the run opens it. */
export interface PlanLegHandles {
    /** The running phase's task run, until it is closed. */
    current: LiveRun | null;
    /** The plan's log, once open. */
    log: RunLog | null;
    /** The plan's own run watchdog (lib/live-watchdog.ts), once its log is open. */
    watchdog: LiveWatchdog | null;
    /** The running plan's totals so far as a killed result (RunPlanOptions.onKillable), once it has started. */
    killPlan: ((reason: string) => PlanResult) | null;
}

export const newPlanLegHandles = (): PlanLegHandles => ({ current: null, log: null, watchdog: null, killPlan: null });

export interface PlanLegContext {
    /** A route leg's bank record (RunPlanOptions.bank). */
    bank?: ReadonlyMap<string, number> | null;
    /** Where the measured spots are kept over a restart (RunPlanOptions.pace). */
    pace?: PaceStore;
    /** RunPlanOptions.gains. */
    gains?: GainWatch;
    /** RunPlanOptions.crowds. */
    crowds?: CrowdFeed;
    /** RunPlanOptions.purse. */
    purse?: PlanView['purse'];
    /** RunPlanOptions.handover. */
    handover?: Predicate;
    /** RunPlanOptions.waitsOut. */
    waitsOut?: true | 'again';
    /** RunPlanOptions.owesCure. */
    owesCure?(): boolean;
    /** The process's run start (ExecuteOptions.runStart). */
    runStart?: RunStart;
    bot: string;
    /** Where the logs, recordings and the plan copy go: `runsDir(bot)` in the CLI. */
    dir: string;
    /** `conductor/runs`: the watchdog's baseline of other runs. */
    runsRoot: string;
    /** The route leg this plan runs as, on its log's `source` and `result` events and its DIGEST lines; none for `--plan`. */
    route?: RouteTag;
    /** The plan file, copied beside the log and linted; none for a plan built in code (a route's task leg). */
    file?: string;
    stops: StopCondition[];
    tickRate: TickRateSource;
    /** `--digest-every`. */
    digestEvery: number;
    /** Where the bot last stood out of combat; the caller tracks it (one tracker for a whole route). */
    safe: SafeTracker;
    /** ExecuteOptions.unsafeEnd */
    unsafeEnd?: (s: BotWorldState) => boolean;
    /** Filled in as the run opens each: the caller's signal path reads them. */
    handles: PlanLegHandles;
    /** Whether the run is being killed: a killed plan starts no further phase. */
    killed(): boolean;
    /** Each result the run holds as it goes (the plan's own, then with its epilogue, then with its floor check). */
    onResult(result: PlanResult): void;
    /** The epilogue after the plan, before the floor check (live-run/epilogue.ts, gated as the caller wants it). */
    epilogue?(result: PlanResult, append: (event: Record<string, unknown>) => void): Promise<TaskResult>;
    print(line: string): void;
    warn(msg: string): void;
}

/**
 * The log with `route` on its `source` event (how watchdog.ts tells a route between legs) and its `result` events (how
 * stats.ts counts the route once), whoever appends them: a kill's result goes through `handles.log` too.
 */
function tagRouteEvents(log: RunLog, route: RouteTag): RunLog {
    return {
        runId: log.runId,
        logFile: log.logFile,
        append: event => log.append(event.type === 'source' || event.type === 'result' ? { ...event, route } : event),
        get ended() {
            return log.ended;
        },
    };
}

/** Runs `def` as a plan run with its own log, watchdog and floor check, and returns its result. */
export async function runPlanLeg(sdk: BotSDK, def: PlanDef, ctx: PlanLegContext): Promise<PlanResult> {
    const { bot, dir, print, warn, handles } = ctx;
    const runId = `${fileStamp()}-plan-${def.name}`;
    const log = ctx.route ? tagRouteEvents(openRunLog(dir, runId), ctx.route) : openRunLog(dir, runId);
    handles.log = log;
    if (ctx.file !== undefined) {
        // Drafts change; the run keeps the source that ran.
        const copy = join(dir, `${runId}.plan.ts`);
        copyFileSync(ctx.file, copy);
        log.append(sourceEvent({ file: ctx.file, copy }));
    } else log.append(sourceEvent(null));
    // a plan that only works from the state it was proven in: said at the start, where a runner can still fix the draft
    // (a route's plans are past that, and the checks that read the text can take a minute)
    const lintText = ctx.file !== undefined && !ctx.route ? readFileSync(ctx.file, 'utf8') : undefined;
    for (const w of planWarnings(def, lintText)) {
        warn(`plan ${def.name}: ${w}`);
        log.append({ type: 'warning', plan: def.name, warning: w });
    }
    const methodRate = methodRateOf(def.method, def.rateSkill);
    handles.watchdog = startLiveWatchdog({
        bot,
        planFile: log.logFile,
        runsRoot: ctx.runsRoot,
        print,
        log: log.append,
        digestEveryMin: ctx.digestEvery,
        ...(ctx.route && { leg: ctx.route.leg }),
        beforeCheck: () => processAwakeClock().beat(),
        ...(methodRate && { methodRate }),
        // the detour signal's shortest route, at what the bot carries and meets now
        estimate: legEstimator(() => {
            const s = sdk.getState();
            return s ? accountOf(s) : NO_ACCOUNT;
        }),
    });
    const firstState = sdk.getState();
    // The plan's own result is held before the epilogue runs: a signal during it prints this one.
    const shelves = shelvesOf(sdk);
    const thefts = theftsOf(sdk);
    let result = await runPlan(def, {
        ...(ctx.bank && { bank: ctx.bank }),
        ...(ctx.pace && { pace: ctx.pace }),
        ...(ctx.gains && { gains: ctx.gains }),
        ...(ctx.crowds && { crowds: ctx.crowds }),
        ...(ctx.purse && { purse: ctx.purse }),
        ...(shelves && { shelves }),
        ...(thefts && { thefts }),
        ...(ctx.handover && { handover: ctx.handover }),
        ...(ctx.waitsOut && { waitsOut: ctx.waitsOut }),
        ...(ctx.owesCure && { owesCure: ctx.owesCure }),
        ...(ctx.runStart && { runStart: ctx.runStart }),
        ...(ctx.unsafeEnd && { unsafeEnd: ctx.unsafeEnd }),
        botName: bot,
        runId,
        logFile: log.logFile,
        sinks: {
            event: event => log.append(event),
            print,
            screenshot: label => runScreenshot(sdk, bot, label),
        },
        stops: ctx.stops,
        tickRate: ctx.tickRate,
        onKillable: killed => {
            handles.killPlan = killed;
        },
        // Through the running phase's driver, so each phase's recording holds every clock read its
        // run made and replays them; the awake clock directly between phases.
        now: () => handles.current?.driver.now() ?? processAwakeClock().now(),
        // Pinned as the drivers' states are: the plan's predicates read the poisoning too (lib/poison.ts).
        state: () => {
            const s = sdk.getState();
            if (!s) throw new Error('no world state from client');
            return pinOf(sdk)(s);
        },
        nextTick: () => nextPinned(sdk, NEXT_TICK_MS),
        newPhaseRun: (p, _index, inputs) => {
            // A killed plan starts nothing more: the next phase would log a run that never was.
            if (ctx.killed()) throw new Error('the run was killed');
            const phase = openLiveRun(sdk, {
                dir,
                task: p.task.name,
                bot,
                // What the task is given: never the phase's own, which may be a function of the view.
                params: inputs?.params,
                stops: [],
                partOf: runId,
                tickRate: ctx.tickRate,
                ...(inputs?.bank && { bank: inputs.bank }),
                ...(inputs?.walkSpells && { walkSpells: inputs.walkSpells }),
                ...(inputs?.ways && { ways: inputs.ways }),
                ...(inputs?.owedPrayers && { owedPrayers: inputs.owedPrayers }),
                ...(inputs?.prayersGoOn && { prayersGoOn: true }),
                ...(ctx.unsafeEnd && { unsafeEnd: true }),
                ...(ctx.runStart?.pending && { runStart: true }),
                ...(p.carry && { carry: p.carry }),
                print,
                warn,
            });
            handles.current = phase;
            return {
                driver: phase.driver,
                sinks: phase.sinks,
                runId: phase.runId,
                logFile: phase.logFile,
                ran: phase.ran,
                close: () => {
                    try {
                        phase.close();
                    } finally {
                        handles.current = null;
                    }
                },
            };
        },
    });
    ctx.onResult(result);
    if (ctx.epilogue) {
        result = (await ctx.epilogue(result, log.append)) as PlanResult;
        ctx.onResult(result);
    }
    // After the epilogue, which defends the bot: the check loads the world model.
    const rated =
        firstState &&
        (await floorCheck({
            method: def.method,
            start: firstState,
            xpGained: result.xpGained,
            ticks: result.timeShare?.total ?? 0,
            bot,
            status: result.status,
        }));
    if (rated) {
        result = { ...result, floorCheck: rated };
        ctx.onResult(result);
        log.append({ type: 'floor-check', ...rated });
        if ('warning' in rated && rated.warning) warn(`plan ${def.name}: ${rated.warning}`);
    }
    return result;
}
