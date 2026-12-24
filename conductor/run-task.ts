// Run one catalog task, or a plan of them, on one bot and print a single machine-readable result.
//
//   bun conductor/run-task.ts --list [<task>... | --all]
//   bun conductor/run-task.ts <bot> <task> [--params '<json>'] [--until <stop>]... [--takeover]
//   bun conductor/run-task.ts <bot> --plan <file> [--until <stop>]... [--takeover]
//   bun conductor/run-task.ts <bot> --route <file|name> [--until ticks:<n>]... [--from <leg>] [--check] [--any-client] [--any-gateway] [--any-xp-rate] [--takeover]
//   any form also takes --objective <title> --journal <abs path> (together): when the run ends, run-task
//   appends its journal line itself (kind run; nothing for a run that never opened a log)
//
//   <stop>: level:<skill>:<n> | xp:<skill>:<n> | minutes:<n> | ticks:<n>   (any one ends the run; for a plan,
//   counted from the plan's start). `minutes` is wall clock; `ticks` is game ticks (400 ms upstream, 200 ms on
//   the local stack: see lib/tick-rate.ts), so use it when a run's game time matters
//
// The last stdout line is always `RESULT <json>` (a TaskResult; a PlanResult for a plan). Exit 0 for
// status "done", 1 otherwise, 2 for a usage error (an error RESULT is printed first). A plain task run
// that follows another plain task run carries a "hint" in its RESULT: repeated work belongs in a plan.
//
// Refuses to start when another controller already drives the bot, unless --takeover. A game
// client must already be attached (conductor/tools/client.ts or the lite runner).
//
// Every run is recorded next to its log, as <runId>.ticks.ndjson.gz, for conductor/tools/replay.ts:
// about 47 KiB a minute of play, 2.8 MB an hour, so always on (sizes in conductor/docs/interruptible-tasks.md).
// A plan (conductor/docs/plans.md) runs in one controller connection. It logs to
// <fileStamp>-plan-<name>.ndjson with a copy of its source beside it (<runId>.plan.ts), and each
// phase is a task run with its own log and recording, as above.
// A route (lib/route.ts, conductor/docs/route-runner-design.md) runs its legs as plans, one after the
// other, in one controller connection: each leg ends with a `LEG <json>` line (and its journal line),
// the last line is the route's RESULT (lib/route-result.ts RouteResult). Exit 0 only when every leg ended done
// or was skipped. `--check` reads the state in observe mode and reports what each leg's plan gates on.
// First, so a fast stack's clock is set before anything reads the time.
// oxlint-disable-next-line import/no-unassigned-import -- run for its effect
import './local/clock/run';
import { clock } from './lib/run-logs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type BotSDK, deriveGatewayUrl } from '../sdk/index';
import type { BotWorldState } from '../sdk/types';
import { isLocalServer, waitForLiveClient, runScript } from '../sdk/runner';
import { type ClientMode, clientWarning, routeClientRefusal, routeGatewayRefusal } from './lib/client-settings';
import { outageLimit } from './lib/outage';
import { GATEWAY_RETRY_MS, GATEWAY_WAIT_MS } from './lib/supervise';
import { listCatalog, loadTask, taskNames } from './lib/catalog';
import { LiveDriver, pinnedStates } from './core/drivers/live';
import { executeTask, type RunStart, TICK_STALL_MS } from './lib/engine';
import {
    epilogueSummary,
    needsEpilogue,
    runEpilogue,
    EPILOGUE_GRACE_TICKS,
    SIGNAL_EPILOGUE_TICKS,
    type Epilogue,
    type SafeTracker,
    trackSafeSpot,
    escapeSpell,
    RECOVERY_SPELLS,
    withEpilogueResult,
} from './lib/epilogue';
import { botInGame, connectSdk, disconnectQuietly, gatewayStatus, loadBotEnv, REPO_ROOT, type BotEnv } from './lib/env';
import { type PlanDef, planParams, type PlanResult } from './lib/plan';
import {
    emitResult as emit,
    errorResult,
    type LegPlan,
    lintRoute,
    type LiveRun,
    loadPlan,
    loadRoute,
    loadRoutePlans,
    openLiveRun,
    parseRunArgs,
    type Printable,
    reloadFile,
    type ResultBase,
    ResultLine,
    runsDir,
    sourceEvent,
    USAGE,
} from './lib/run-cli';
import { runScreenshot, screenshotsPending, settleScreenshots } from './lib/screenshot';
import { eatLineOf, type TaskDef, type TaskResult } from './lib/task';
import { errMessage, fileStamp, totalXp } from './lib/util';
import type { StopCondition } from './lib/stop';
import { BASE_TICK_MS, startTickRate, tickRateFields, type TickRateSource } from './lib/tick-rate';
import { appendRunLine, describeCommand } from './lib/journal';
import { processAwakeClock } from './lib/awake-clock';
import { ticksFromBank } from './lib/bank-away';
import { recordShelves, shelfRecordPath } from './lib/shelf-memory';
import { gridRecordPath, keepGrid } from './lib/grid-memory';
import { serverRecord } from './lib/kept-file';
import { recordThefts, theftRecordPath } from './lib/theft-memory';
import { type BankRecorder, bankRecordPath, bankUnnoted, mayBlameBank, recordBank } from './lib/bank-record';
import { type RestockBook, restockBook, restocksPath } from './lib/restock';
import { paceRecordPath, paceStore } from './lib/pace-record';
import { ASK_EVERY_MS, type CrowdFeed, crowdFeed, feedIsKept, worldFeedPath } from './lib/crowd-feed';
import { GainWatch } from './lib/gain-watch';
import { deathBook, deathsPath, markLooked, takeReload } from './lib/deaths';
import { ironmanWatch, readIronmanStatus } from './lib/ironman-status';
import { auditPurchases } from './lib/shop-audit';
import { openShopLedger, shopLedgerPath } from './lib/shop-ledger';
import { xpRateWatch } from './lib/xp-rate';
import { exposedBy } from './lib/exposure';
import { closeWhenSilent, legMayLogOut, routeEndLeaves, settleCut, signalEpilogue } from './lib/leaving';
import { newPlanLegHandles, type PlanLegHandles, runPlanLeg } from './lib/plan-leg';
import { rowName, repeatFailureBlock } from './lib/leg-failures';
import { type LegSpec, type RouteDef } from './lib/route';
import { routeCheck } from './lib/route-check';
import {
    RESUME,
    type RouteLegRow,
    type RouteResult,
    type RouteStatusUpdate,
    routeEndStatus,
    repeatRefusal,
    startRefusal,
} from './lib/route-result';
import { type LegRun, runRoute } from './lib/route-run';
import { routeReadsBank } from './lib/route-start';
import { routeView } from './lib/route-view';
import { shortNeeds } from './lib/plan/kit';
import { attackers } from './lib/interrupts';
import { bankOpenStopped, newAccountBank, openRouteBank, type RouteBankOpen } from './lib/route-bank';
import {
    codeHash,
    legFingerprint,
    ROUTE_CODE_DIRS,
    routeFailureLedger,
    routeFailuresPath,
    sharedCode,
} from './lib/route-failures';
import { routeStatusPath, writeRouteStatus } from './lib/route-status';
import { clientPairsPrayers } from './tools/lib/client';
import { takeBeforeSave } from './tools/lib/leg-saves';
import { appendLegMet, appendLegRefill, appendRouteEnd } from './lib/runs';

const argv = process.argv.slice(2);

if (argv.includes('--list')) {
    try {
        console.log(await listCatalog(argv.filter(a => a !== '--list')));
    } catch (e) {
        console.error(errMessage(e));
        process.exit(1);
    }
    process.exit(0);
}

const { args, error: usageError } = parseRunArgs(argv);
const { bot: botName, task: taskName, params: rawParams, stops, takeover, journal } = args;
const startedAt = Date.now();
/** The one RESULT line: the run's own, or a kill's or an error's in its place. */
const resultLine = new ResultLine();
const exitCode = () => (resultLine.printed?.status === 'done' ? 0 : 1);

/** A route's RESULT (or its `--check` report), not a task's or a plan's. */
const isRouteResult = (r: Printable): r is Exclude<Printable, TaskResult> => 'legs' in r;

const emitResult = (result: Printable): boolean => {
    // A route's legs journal themselves as they end, and its own `watchdog` holds their findings.
    if (isRouteResult(result)) {
        const printed = resultLine.print(result);
        if (printed && !('check' in result)) writeRouteEnd(result);
        // the route's end into its last leg's log, where stats.ts reads it (a --check report ran no leg)
        if (printed && 'stop' in result) {
            try {
                appendRouteEnd(result);
            } catch (e) {
                console.error(`run-task: route end not logged: ${errMessage(e)}`);
            }
        }
        return printed;
    }
    // a plan's RESULT carries what its own watchdog found
    const found = planHandles.watchdog?.finish() ?? [];
    return emit(found.length > 0 ? { ...result, watchdog: found } : result, {
        resultLine,
        runsDir: runsDir(botName),
        isPlan: args.plan !== null,
        journal: journal && { ...journal, command: describeCommand(args) },
    });
};

/** What the plan run has open (its log, watchdog, running phase, kill totals); a route's legs each have their own. */
const planHandles: PlanLegHandles = newPlanLegHandles();

/** The log of the route's last leg or prep run, which takes the route-end epilogue's events. */
let lastLegLog: PlanLegHandles['log'] = null;

type LoadedPlan = { def: PlanDef; path: string };
/** The plan being run, once its file has loaded. */
let plan: LoadedPlan | null = null;

/** The route being run: its per-leg values in place of the plan run's process-wide ones. */
interface RouteRun {
    def: RouteDef;
    /** The plan each `plan` or `draft` leg and prep names, as loaded and linted. */
    plans: Map<LegSpec, LegPlan>;
    /** The route so far as a killed stop (RouteDeps.onKillable), once runRoute has started. */
    soFar: ((reason: string, current?: { run: LegRun; result: PlanResult }) => RouteResult) | null;
    /** The leg or prep run in progress and what it has open; null from its end (journaled then) to the next start. */
    leg: { run: LegRun; handles: PlanLegHandles; held: PlanResult | null } | null;
    /** The route's own result, once runRoute has returned. */
    result: RouteResult | null;
}
/** The route, once its file and its legs' plans have loaded. */
let route: RouteRun | null = null;
/** What a `--go-on` route keeps for the processes after this one: told of a signal at once, as its RESULT may not come. */
let routeBook: RestockBook | null = null;
/** The last leg status written to the route's status file. */
let lastRouteStatus: RouteStatusUpdate | null = null;

/**
 * The route's end over its status file, once runRoute has started here (a process refused before then, a second
 * controller among them, must not end the status of a route another process runs). A failure only warns.
 */
function writeRouteEnd(result: RouteResult): void {
    if (!route?.soFar) return;
    // a repeat-failure refusal ran nothing: the file keeps the last run's leg and fingerprint
    if (result.stop.kind === 'repeat-failure' && lastRouteStatus === null) return;
    try {
        writeRouteStatus(routeStatusPath(botName), routeEndStatus(result, lastRouteStatus));
    } catch (e) {
        console.error(`run-task: route status not written: ${errMessage(e)}`);
    }
}

/** The engine's tick length, measuring from the start of the job (the run does not wait for it). */
let tickRate: TickRateSource | undefined;
/** The client's settings: known at once, so a result made before the measurement has it. */
let mode: ClientMode = {};

/** The tick rate as far as it is known now. */
const tickRateNow = () => tickRateFields({ ...tickRate?.get(), ...mode });

/** What the run in progress has open: the plan's, or the route's running leg's. */
const legHandles = (): PlanLegHandles | null =>
    args.route !== undefined ? (route?.leg?.handles ?? null) : planHandles;

/** Who the result of a run that never produced one is for. */
function resultBase(): ResultBase {
    const tick = tickRateNow();
    // a route leg killed before its plan started counts as the route's
    if (args.route !== undefined) return { task: routeTask(), bot: botName, params: {}, ...tick };
    if (plan) return { task: `plan:${plan.def.name}`, bot: botName, params: planParams(plan.def), ...tick };
    // A plan that never loaded is named by the file asked for.
    if (args.plan !== null) return { task: `plan:${args.plan}`, bot: botName, params: {}, ...tick };
    return { task: taskName, bot: botName, params: rawParams, ...tick };
}

/**
 * The result of a run that never produced one. A plan's has no phase totals: it never got as far as
 * running one (a killed plan that did adds up its own, through `killPlan`).
 */
function runFailure(
    reason: string,
    durationMs = Date.now() - startedAt,
    log: { runId: string; logFile: string } | null = null,
): TaskResult | PlanResult {
    const result = errorResult(resultBase(), reason, durationMs, log);
    return args.plan !== null || args.route !== undefined ? { ...result, phases: [], recent: [] } : result;
}

/** The route's name, or the file asked for while it has not loaded. */
const routeTask = () => `route:${route?.def.name ?? args.route}`;

/**
 * A route RESULT for a route that ended without its own: the legs so far when it had started (a `killed` stop
 * becomes `failed`, status `error`, for anything but a kill), else none.
 */
function routeEnd(reason: string, killed: boolean, current?: { run: LegRun; result: PlanResult }): RouteResult {
    const soFar = route?.soFar?.(reason, current);
    const tick = tickRateNow();
    const base: RouteResult = soFar ?? {
        task: routeTask(),
        status: 'stopped',
        bot: botName,
        ...tick,
        stop: { kind: 'killed', leg: null, reason, resume: RESUME },
        legs: [],
        ticks: 0,
        idleTicksBetweenLegs: 0,
        watchdog: [],
    };
    return killed ? base : { ...base, status: 'error', stop: { ...base.stop, kind: 'failed' } };
}

/** The result of a run that never produced one, the route's for a route. */
function failure(reason: string, durationMs?: number): Printable {
    return args.route !== undefined ? routeEnd(reason, false) : runFailure(reason, durationMs);
}

/** Print the RESULT line for a run that never produced one, and exit. */
function bail(reason: string, code = 1): never {
    emitResult(failure(reason));
    process.exit(code);
}

if (usageError !== undefined) {
    console.error(`run-task: ${usageError}\n${USAGE}`);
    bail(`usage: ${usageError}`, 2);
}

/** The route and every plan its legs name, linted: a route that would fail on its own shape is refused here. */
async function loadRouteRun(file: string): Promise<RouteRun> {
    let def: RouteDef;
    try {
        ({ def } = await loadRoute(file));
    } catch (e) {
        console.error(`run-task: ${errMessage(e)}`);
        bail(errMessage(e), 2);
    }
    const { plans, errors: loadErrors } = await loadRoutePlans(def);
    const run: RouteRun = { def, plans, soFar: null, leg: null, result: null };
    route = run;
    for (const e of loadErrors) console.error(`run-task: route ${def.name}: ${e}`);
    const { errors, warnings } = lintRoute(def, plans, { live: !args.check });
    for (const w of warnings) console.error(`run-task: route ${def.name}: ${w}`);
    if (args.from !== undefined && !def.legs.some(l => l.name === args.from))
        errors.push(`--from: no leg "${args.from}"; legs: ${def.legs.map(l => l.name).join(', ')}`);
    if (errors.length) {
        for (const e of errors) console.error(`run-task: route ${def.name}: ${e}`);
        bail(`route ${def.name} refused: ${errors.join('; ')}`, 2);
    }
    return run;
}

/** What to run: a catalog task, a plan or a route. */
async function loadJob(): Promise<{ task: TaskDef } | { plan: LoadedPlan } | { route: RouteRun }> {
    if (args.route !== undefined) return { route: await loadRouteRun(args.route) };
    if (args.plan !== null) {
        let loaded: LoadedPlan;
        try {
            loaded = await loadPlan(args.plan);
        } catch (e) {
            console.error(`run-task: ${errMessage(e)}`);
            bail(errMessage(e), 2);
        }
        plan = loaded;
        return { plan: loaded };
    }
    try {
        return { task: await loadTask(taskName) };
    } catch (e) {
        const reason = `no task "${taskName}" (${errMessage(e)}). Known: ${taskNames().join(', ')}`;
        console.error(`run-task: ${reason}`);
        bail(reason, 2);
    }
}
const job = await loadJob();

/** The task run (a route's bank open included), until it is closed. */
let current: LiveRun | null = null;
/** What the run produced, once it has. */
let ranResult: TaskResult | undefined;
/** Set by the first SIGTERM or SIGHUP once connected: the run is being killed, and its epilogue is the signal path's. */
let killSignalled = false;
/** The run is being stopped: a kill signal, or a RESULT already printed (SIGINT prints it at once). */
const stopping = () => killSignalled || !!resultLine.printed;
/** The signal path (kill the run, epilogue, RESULT, exit), once begun; the script waits for it before returning. */
let signalFlow: Promise<void> | null = null;
/** The game tick the script began at: a death since then makes the epilogue skip (the state is a respawn). */
let startTick: number | null = null;
/** Where the bot last stood out of combat, once a run tracks it. */
let liveSafe: SafeTracker | null = null;

/**
 * A killed run's result, written to the logs of the run (or the plan and its running phase) unless
 * they hold their own; a log takes one result, so the run's own, coming later, is dropped. A plan's
 * carries its totals so far, the cut phase run counted as `error`, so stats keeps its XP and runs.
 * For a route it is the running leg's (a plan's), which the route's RESULT counts as its last row.
 */
function killedResult(reason: string): TaskResult | PlanResult {
    const run = current;
    if (args.plan === null && args.route === undefined)
        return run?.kill(reason, Date.now() - startedAt) ?? runFailure(reason);
    const h = legHandles();
    // a route's bank open is a task run of its own
    run?.kill(reason);
    h?.current?.kill(reason);
    const log = h?.log ?? null;
    const killed = h?.killPlan?.(reason) ?? runFailure(reason, undefined, log && !log.ended ? log : null);
    log?.append({ type: 'result', ...killed });
    return killed;
}

/** A route run's journal line (`what` names it: `leg <row name>`, or `bank open`): at its end, or on the kill path. */
function journalLeg(what: string, result: TaskResult): void {
    if (!journal) return;
    try {
        appendRunLine(result, {
            objective: journal.objective || (route?.def.name ?? ''),
            file: journal.file,
            command: `${describeCommand(args)} (${what})`,
        });
    } catch (e) {
        console.error(`run-task: journal not written: ${errMessage(e)}`);
    }
}

/**
 * A route killed now: the leg in progress (if any) is killed as a plan run is (or, once its plan has ended, keeps the
 * result it holds), journaled, and counted as the route's last row; a route with its own result keeps it.
 */
function routeKilled(reason: string): RouteResult {
    if (route?.result) return route.result;
    const leg = route?.leg;
    if (!leg) {
        current?.kill(reason);
        return routeEnd(reason, true);
    }
    const killed = leg.held ?? killedResult(reason);
    journalLeg(`leg ${rowName(leg.run)}`, killed);
    const found = leg.handles.watchdog?.finish() ?? [];
    const out = routeEnd(reason, true, { run: leg.run, result: killed as PlanResult });
    out.watchdog.push(...found.map(w => `${leg.run.leg.name}: ${w}`));
    return out;
}

// Registered before runScript's own handlers so a killed run still prints its RESULT line. The
// process's exit code on a signal is runScript's: its handler (registered once connected)
// disconnects and exits 130/143/129 (SIGINT/SIGTERM/SIGHUP) within 5s, at once on a second signal.
// This timer is only the backup, for a signal before runScript's handler is in place, and exits
// with the printed result's code. Once connected SIGTERM and SIGHUP are taken over by `handleKillSignals`
// (below), which runs a capped epilogue before the RESULT; SIGINT stays as above (a person at a terminal
// wants out now, and a plan's interruptible stop is the way to end a fight cleanly).
const SIGNAL_EXIT_GRACE_MS = 6000;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
        // A repeated signal, or one after the RESULT line, adds nothing.
        if (resultLine.printed) return;
        routeBook?.said();
        // The kill path (SIGTERM, SIGHUP) owns the RESULT: a SIGINT during its epilogue prints what it holds, and
        // builds no new killed result.
        if (killSignalled) {
            const held = signalResult ?? ranResult;
            if (held) emitResult(held);
            process.exit(130);
        }
        // A run that has its result (runScript is disconnecting) was not cut short: that is its RESULT.
        if (args.route !== undefined) emitResult(routeKilled(`killed by ${signal}`));
        else emitResult(ranResult ?? killedResult(`killed by ${signal}`));
        // Until the process exits, the engine winds down and runScript reports the disconnect (its
        // `── Error ──` and a stack, when the disconnect rejects the script), on stdout: send that
        // to stderr, so the RESULT stays the last stdout line and the diagnostics survive.
        console.log = console.error;
        console.info = console.error;
        setTimeout(() => process.exit(exitCode()), SIGNAL_EXIT_GRACE_MS);
    });
}

let env: BotEnv;
try {
    env = loadBotEnv(botName);
} catch (e) {
    bail(errMessage(e), 2); // a usage error, as in the other tools
}

/** The run's console lines; none once the RESULT is printed, which must stay the last stdout line. */
const print = (line: string) => {
    if (!resultLine.printed) console.log(line);
};

/** The state now, read as the drivers read it (pinOf): the combat flags in server ticks. */
const readPinned = (sdk: BotSDK) => pinnedStates(sdk).getState();

// `--check` acts on nothing: an observe connection (never a controller, so no lease to refuse), one state read.
if (args.check && 'route' in job) {
    let sdk: BotSDK | undefined;
    try {
        sdk = await connectSdk(env, 'observe');
        if (!(await waitForLiveClient(sdk))) throw new Error('no live game client is attached');
        const state = readPinned(sdk);
        if (!state) throw new Error('no world state from client');
        const { def, plans } = job.route;
        const failures = routeFailureLedger(routeFailuresPath(botName), def.name);
        if (failures.readWarning) console.error(`run-task: route failures not read: ${failures.readWarning}`);
        const report = routeCheck(def, {
            bot: botName,
            state,
            plan: spec => plans.get(spec)!.def,
            shortOf: shortNeeds,
            ...(args.from !== undefined && { from: args.from }),
            failures: failures.records,
            fingerprintOf: spec => legFingerprint(spec, plans.get(spec)?.source),
        });
        for (const row of report.legs) print(`CHECK ${JSON.stringify(row)}`);
        await disconnectQuietly(sdk);
        emitResult(report);
        process.exit(exitCode());
    } catch (e) {
        if (sdk) await disconnectQuietly(sdk); // process.exit skips the finally
        bail(`check: ${errMessage(e)}`);
    }
}

// The gateway's controller lease refuses a second controller by itself; this pre-check fails
// sooner, with a message naming the flag. It is also the only guard on a gateway that predates
// the lease, where a new control connection silently pre-empts the existing one.
if (!takeover) {
    let controllers = 0;
    try {
        ({ controllers } = await gatewayStatus(env));
    } catch {
        // Gateway unreachable: runScript reports the connection failure itself.
    }
    if (controllers > 0)
        bail(
            `${botName} already has ${controllers} controller(s) attached (another task or script is driving it); wait for it to finish or report back. --takeover pre-empts it: only for a run that is yours`,
        );
}

const dir = runsDir(botName);
const warn = (msg: string) => console.error(`run-task: ${msg}`);

/** The epilogue's own driver while one runs: the wall backstop closes it so it stops sending before the disconnect. */
let epilogueDriver: LiveDriver | null = null;
/** The run's own epilogue while it is in flight: a signal cuts it and runs the signal path's in its place. */
let normalEpilogue: Promise<TaskResult> | null = null;
/** What the signal path will print, set before its epilogue starts: a second signal prints it too. */
let signalResult: Printable | null = null;

/** The epilogue of this process that logged the bot out, once one did. */
let loggedOut: Epilogue | null = null;

/** How often the gateway is asked whether a bot pressing the logout button has left. */
const LOGOUT_POLL_MS = 500;

/**
 * A run that ends with the bot under attack or poisoned, `done` included, gets lib/epilogue.ts before the process
 * exits and the guards with it: eat, run, teleport, hold the bot's own fight, cure or restock a poisoned bot. `leaving`
 * (nothing takes the bot over: every end but a route leg with a next one) also covers a bot standing where it may be
 * attacked, and logs it out there (`ended: 'logged out'`): its client has exited and must be started again. Up to
 * EPILOGUE_TICKS (60 s, as long again while still hit with food held); SIGNAL_EPILOGUE_TICKS (20 s) when `signalPath` is set, and for a done leg of a route, plus
 * the logout wait past it (EPILOGUE_GRACE_TICKS) when leaving. The result keeps its status and reason and gains an `epilogue`. Skipped when the client is gone or another controller
 * took the bot over (no connection to act through).
 */
function withEpilogue(
    sdk: BotSDK,
    result: TaskResult,
    safe: SafeTracker,
    append: (event: Record<string, unknown>) => void,
    say: (line: string) => void,
    // The signal path runs its own, capped, and the run's normal one yields to it.
    signalPath = false,
    leaving = true,
): Promise<TaskResult> {
    const runStartTick = startTick;
    // Once out there is nothing to act on, though the last state the SDK holds still says in game.
    if (loggedOut || (killSignalled && !signalPath)) return Promise.resolve(result);
    if (!needsEpilogue(result, leaving) || sdk.getConnectionState() !== 'connected' || resultLine.printed) {
        if (result.holdsDialog && sdk.getConnectionState() === 'connected' && !resultLine.printed)
            say('epilogue: skipped: the run holds its dialog open for the next phase');
        return Promise.resolve(result);
    }
    // Its own driver, unrecorded: a recording replays the run's decisions, which end where the run did.
    const driver = new LiveDriver(
        sdk,
        { event: append, print: say, screenshot: label => runScreenshot(sdk, botName, label) },
        TICK_STALL_MS,
    );
    epilogueDriver = driver;
    const bankNotedAgain = bankUnnoted(sdk);
    // A logged-out lite client publishes nothing more: the gateway says it has left, and the driver is closed.
    let gone = false;
    let watch: ReturnType<typeof setInterval> | undefined;
    const loggingOut = () => {
        watch ??= setInterval(async () => {
            if ((await botInGame(env)) !== false) return;
            gone = true;
            driver.close();
        }, LOGOUT_POLL_MS);
    };
    // A kill is often the client's end (supervise.ts): with nothing to act with, the RESULT must not wait for ticks.
    const unwatch = signalPath
        ? closeWhenSilent({
              stateAge: () => sdk.getStateAge(),
              loggingOut: () => watch !== undefined,
              close: silentMs => {
                  say(`epilogue: no state from the client for ${Math.round(silentMs / 1000)}s: giving up`);
                  driver.close();
              },
          })
        : undefined;
    let flow: Promise<TaskResult> | null = null;
    flow = (async (): Promise<TaskResult> => {
        try {
            const epilogue = await runEpilogue(driver, {
                safe: safe.spot(),
                poisonedAt: safe.poisonedAt?.(),
                eatBelow: eatLineOf(result),
                ...(runStartTick !== null && { runStartTick }),
                ...((signalPath || (result.status === 'done' && !leaving)) && { budgetTicks: SIGNAL_EPILOGUE_TICKS }),
                ...(leaving && {
                    leave: {
                        exposed: s => exposedBy(s, safe.attacks?.()),
                        loggingOut,
                        gone: () => gone,
                        holdsDialog: result.holdsDialog,
                    },
                }),
            });
            if (!epilogue) return result;
            if (epilogue.ended === 'logged out') loggedOut = epilogue;
            append({ type: 'epilogue', ...epilogue });
            say(epilogueSummary(epilogue));
            // The final position, HP and combat state are the bot's now.
            return withEpilogueResult(result, epilogue, readPinned(sdk));
        } finally {
            unwatch?.();
            clearInterval(watch);
            driver.close();
            bankNotedAgain();
            if (epilogueDriver === driver) epilogueDriver = null;
            if (normalEpilogue === flow) normalEpilogue = null;
        }
    })();
    if (!signalPath) normalEpilogue = flow;
    return flow;
}

/**
 * The route's end, after its last leg's own epilogue (which lets the bot stay in the game): the route stops here, so
 * the bot is looked after as one to be left. Returns the route's result, with the epilogue when it did anything.
 */
async function leaveRoute(
    sdk: BotSDK,
    result: RouteResult,
    safe: SafeTracker,
    append: (event: Record<string, unknown>) => void,
    signalPath = false,
): Promise<RouteResult> {
    // A leg's epilogue logged it out already: the route's result says so too.
    if (loggedOut) return { ...result, epilogue: loggedOut };
    const end = { status: result.status, reason: result.stop.reason } as TaskResult;
    const { epilogue } = await withEpilogue(sdk, end, safe, append, print, signalPath);
    return epilogue ? { ...result, epilogue: epilogue as Epilogue } : result;
}

/** Slack on the kill epilogue's wall backstop, over the ticks it may take. */
const KILL_EPILOGUE_SLACK_MS = 5000;

/**
 * The one wall for all a killed run does for the bot (lib/leaving.ts signalEpilogue): SIGNAL_EPILOGUE_TICKS plus grace
 * at the engine's tick length (35.4 s at 400 ms, 20.2 s at 200 ms; 400 until measured) and slack. With
 * WALL_SETTLE_MS, the RESULT prints within that of the signal.
 */
const killEpilogueWallMs = (): number =>
    (SIGNAL_EPILOGUE_TICKS + EPILOGUE_GRACE_TICKS) * (tickRate?.get()?.tickMs ?? BASE_TICK_MS) + KILL_EPILOGUE_SLACK_MS;

/** Closes the driver of the epilogue running now, if any: it sends nothing more and returns what it holds. */
const closeEpilogue = () => epilogueDriver?.close();

/**
 * SIGTERM and SIGHUP, once connected, replace runScript's handlers (which disconnect and exit within 5 s, so
 * nothing could run after the kill): the first stops the run, runs the signal path's epilogue (which may log the bot
 * out) under one wall (killEpilogueWallMs), prints the RESULT (the kill's own, with the `epilogue`), then disconnects
 * and exits 143/129 as runScript did. A run's own epilogue in flight is cut and the signal path's runs in its place;
 * the RESULT is then the run's own. A run that has its result and no epilogue in flight is not cut short: that is its
 * RESULT. A second signal prints the RESULT as held (a no-op once printed) and exits at once.
 * For a route the RESULT is the route's so far, the leg in progress (killed as a plan run is, and journaled) its last
 * row; a leg's epilogue in flight is cut the same way, and the route's end is the one that runs.
 */
function handleKillSignals(sdk: BotSDK): void {
    const codes = { SIGTERM: 143, SIGHUP: 129 } as const;
    const finish = (code: number) => {
        // The engine winds down and runScript reports the disconnect on stdout: send it to stderr, so the
        // RESULT stays the last stdout line.
        console.log = console.error;
        console.info = console.error;
        setTimeout(() => process.exit(code), 5000);
        sdk.disconnect().finally(() => process.exit(code));
    };
    for (const signal of ['SIGTERM', 'SIGHUP'] as const) {
        process.removeAllListeners(signal);
        process.on(signal, () => {
            const code = codes[signal];
            if (killSignalled) {
                const held = signalResult ?? ranResult;
                if (held) emitResult(held);
                process.exit(code);
            }
            killSignalled = true;
            routeBook?.said();
            if (args.route !== undefined) {
                routeSignal(sdk, signal, () => finish(code));
                return;
            }
            if (normalEpilogue && ranResult) {
                const inFlight = normalEpilogue;
                const held = ranResult;
                signalResult = held;
                const h = legHandles();
                const append = (current ?? h?.current)?.append ?? h?.log?.append ?? (() => {});
                signalFlow = (async () => {
                    let out: TaskResult = held;
                    try {
                        out = await signalEpilogue({
                            wallMs: killEpilogueWallMs(),
                            inFlight,
                            close: closeEpilogue,
                            run: async cut => {
                                if (!liveSafe) return cut ?? held;
                                const after = await withEpilogue(sdk, held, liveSafe, append, print, true);
                                // nothing left to do: what the cut one did stands
                                return after.epilogue ? after : cut ? settled(sdk, cut) : held;
                            },
                            fallback: held,
                        });
                    } catch (e) {
                        warn(`epilogue on ${signal} failed: ${errMessage(e)}`);
                    }
                    emitResult(out);
                    finish(code);
                })();
                return;
            }
            if (ranResult || resultLine.printed) {
                signalResult = ranResult ?? killedResult(`killed by ${signal}`);
                emitResult(signalResult);
                finish(code);
                return;
            }
            const h = legHandles();
            const append = (current ?? h?.current)?.append ?? h?.log?.append ?? (() => {});
            const killed = killedResult(`killed by ${signal}`);
            signalResult = killed;
            // Stop the run's steps: they must not send while the epilogue acts.
            (current ?? h?.current)?.driver.close();
            signalFlow = (async () => {
                let out: TaskResult | PlanResult = killed;
                try {
                    if (liveSafe)
                        out = await signalEpilogue<never, TaskResult | PlanResult>({
                            wallMs: killEpilogueWallMs(),
                            inFlight: null,
                            close: closeEpilogue,
                            run: () => withEpilogue(sdk, killed, liveSafe!, append, print, true),
                            fallback: killed,
                        });
                } catch (e) {
                    warn(`epilogue on ${signal} failed: ${errMessage(e)}`);
                }
                emitResult(out);
                finish(code);
            })();
        });
    }
}

/** A cut epilogue's result as the bot stands now (lib/leaving.ts settleCut). */
const settled = (sdk: BotSDK, cut: TaskResult): TaskResult =>
    settleCut(cut, sdk.getConnectionState() === 'connected' ? readPinned(sdk) : null, liveSafe);

/** The route's part of handleKillSignals: its RESULT so far, after the signal path's epilogue. */
function routeSignal(sdk: BotSDK, signal: 'SIGTERM' | 'SIGHUP', finish: () => void): void {
    const reason = `killed by ${signal}`;
    const run = route?.leg ?? null;
    const runDriver = current ?? run?.handles.current ?? null;
    const append = runDriver?.append ?? run?.handles.log?.append ?? lastLegLog?.append ?? (() => {});
    const inFlight = normalEpilogue;
    const soFar = routeKilled(reason);
    signalResult = soFar;
    // Stop the run's steps: they must not send while the epilogue acts.
    runDriver?.driver.close();
    signalFlow = (async () => {
        try {
            // The route stops here: the bot is left.
            signalResult = await signalEpilogue<TaskResult, RouteResult>({
                wallMs: killEpilogueWallMs(),
                inFlight,
                close: closeEpilogue,
                run: async cut => {
                    if (!liveSafe) return soFar;
                    const out = await leaveRoute(sdk, soFar, liveSafe, append, true);
                    const before = cut && settled(sdk, cut).epilogue;
                    return out.epilogue || !before ? out : { ...out, epilogue: before };
                },
                fallback: soFar,
            });
        } catch (e) {
            warn(`epilogue on ${signal} failed: ${errMessage(e)}`);
        }
        emitResult(signalResult ?? soFar);
        finish();
    })();
}

/** The bank as the last process left it, where it still holds (lib/bank-record.ts). */
let keptBank: ReadonlyMap<string, number> | null = null;
/** The bank of some process before, which may have changed since (BankRecorder.old). */
let oldBank: ReadonlyMap<string, number> | null = null;
/** The bank as this process has seen it (BankRecorder.seen). */
let seenBank: BankRecorder['seen'] | null = null;

/** Where a plan keeps what it measured of a crowded spot (lib/pace-record.ts). */
const paceKept = (sdk: BotSDK) =>
    paceStore({
        path: paceRecordPath(botName),
        server: env.server ?? '',
        xp: () => {
            const s = sdk.getState();
            return s && s.skills.length > 0 ? totalXp(s) : undefined;
        },
        warn,
    });

/**
 * The players at the spots far off, on a server elsewhere: conductor/tools/world-feed.ts counts them beside this process and ends when
 * it does, whose exit closes the pipe. RS_WORLD_FEED=off runs without; RS_WORLD_FEED=<file> reads that file instead, on any server.
 */
const startWorldFeed = (): CrowdFeed | undefined => {
    const given = process.env.RS_WORLD_FEED;
    if (given === 'off') return undefined;
    if (given) return crowdFeed({ path: given, server: env.server ?? '', withSelf: false });
    if (isLocalServer(env.server)) return undefined;
    const { server } = env;
    const path = worldFeedPath(server);
    let feed: Bun.Subprocess | undefined;
    /** One feed does for all the bots here: this run starts its own only while no other's is at work. */
    const keep = () => {
        if ((feed && feed.exitCode === null && feed.signalCode === null) || feedIsKept(path, server)) return;
        try {
            feed = Bun.spawn([process.execPath, join(REPO_ROOT, 'conductor/tools/world-feed.ts'), botName], {
                stdin: 'pipe',
                // stdout ends with the RESULT line
                stdout: 'ignore',
                stderr: 'inherit',
            });
            feed.unref();
        } catch (e) {
            warn(`world feed not started: ${errMessage(e)}`);
        }
    };
    keep();
    setInterval(keep, ASK_EVERY_MS).unref();
    return crowdFeed({ path, server, withSelf: true });
};
let crowds: CrowdFeed | undefined;

/** How long the bot has gained nothing, over the route's legs; tools/supervise.ts reads the lines. */
const gains = new GainWatch(line => print(`NO-GAIN ${JSON.stringify(line)}`));

/** Ticks after a death before the next leg of a `--go-on` route starts. */
const RESPAWN_SETTLE_TICKS = 20;

/** This process is one run: its first task run switches off the prayers an earlier, killed one left on. */
const runStart: RunStart = { pending: true };

/** The RESULT was printed before the run's screenshots settled. */
let printedEarly = false;

const run = await runScript(
    async ({ sdk }) => {
        handleKillSignals(sdk);
        startTick = readPinned(sdk)?.tick ?? null;
        const recorder = recordBank(sdk, {
            path: bankRecordPath(botName),
            server: env.server ?? '',
            warn,
            ticksFromBank,
        });
        recordShelves(sdk, pinnedStates(sdk), { path: shelfRecordPath(botName), server: env.server ?? '', warn });
        keepGrid(serverRecord(gridRecordPath(botName), env.server ?? ''), e => warn(`grid.json: ${errMessage(e)}`));
        recordThefts(sdk, pinnedStates(sdk), { path: theftRecordPath(botName), server: env.server ?? '', warn });
        openShopLedger({
            path: shopLedgerPath(botName),
            server: env.server ?? '',
            noStatus: args.notIronman,
            warn,
        });
        auditPurchases(sdk, { read: () => readIronmanStatus(env.webOrigin, env.username), warn });
        keptBank = recorder.kept;
        oldBank = recorder.old;
        seenBank = () => recorder.seen();
        // every end but SIGKILL, the signal paths' included
        process.on('exit', () => {
            const end = resultLine.printed;
            recorder.save(!!end && 'status' in end && mayBlameBank(end));
        });
        // A dropped gateway line leaves the bot in the game: the run goes on once it is back, up to a limit. The control
        // lease comes back only if it is free, and nothing chosen before the drop is sent (lib/outage.ts).
        const outage = outageLimit(sdk, GATEWAY_WAIT_MS);
        try {
            await Promise.race([runJob(sdk), outage.reached]);
        } finally {
            outage.stop();
            // A kill is being finished (epilogue, RESULT, exit): the process must not wind down under it.
            if (signalFlow) await signalFlow;
        }
        // A screenshot still in flight needs the connection: the RESULT goes first, then it is waited for.
        if (screenshotsPending()) {
            const done = ('route' in job ? job.route.result : null) ?? ranResult;
            if (done) printedEarly = emitResult(done);
            await settleScreenshots();
        }
    },
    {
        printState: false,
        takeover,
        onDisconnect: 'ignore', // `outageLimit` ends the run
        reconnectMaxDelay: GATEWAY_RETRY_MS,
    },
);

async function runJob(sdk: BotSDK): Promise<void> {
    // A host sleep (a suspended VM): the run's clock leaves it out of `minutes:` stops and durations
    // (lib/awake-clock.ts); the logs mark it, so the watchdog leaves it out too.
    processAwakeClock().onSleep(s => {
        print(
            `run-task: the host slept ${Math.round(s.ms / 60_000)}m (${clock(s.from)} to ${clock(s.to)} UTC); the run's clock leaves it out`,
        );
        const event = { type: 'sleep', from: s.from, to: s.to, ms: s.ms };
        const h = legHandles();
        h?.log?.append(event);
        (current ?? h?.current)?.append(event);
    });
    // Measured while the run goes (it takes seconds); a run reads it at its end. `tickMsUnknown` when the gateway can't say.
    const state = sdk.getState();
    mode = { ...(state && { tickEnd: state.tickEnd === true }), prayersPaired: clientPairsPrayers(botName) };
    const rate = (tickRate = startTickRate(env.gatewayOrigin, botName, warn, mode));
    const unlike = clientWarning(mode);
    if (unlike) warn(unlike);
    if ('task' in job) {
        const { task } = job;
        const live = openLiveRun(sdk, {
            dir,
            task: task.name,
            bot: botName,
            params: rawParams,
            stops,
            tickRate: rate,
            runStart: runStart.pending,
            print,
            warn,
        });
        current = live;
        const safe = trackSafeSpot(pinnedStates(sdk));
        liveSafe = safe;
        try {
            live.append(sourceEvent(null));
            ranResult = await executeTask(task, {
                driver: live.driver,
                sinks: live.sinks,
                botName,
                runId: live.runId,
                logFile: live.logFile,
                ran: live.ran,
                rawParams,
                stops,
                tickRate: rate,
                runStart,
            });
            // `ranResult` already holds the run's own result: a signal during the epilogue prints that.
            ranResult = await withEpilogue(sdk, ranResult, safe, live.append, print);
        } finally {
            safe.stop();
            try {
                live.close();
            } finally {
                current = null;
            }
        }
        return;
    }

    crowds = startWorldFeed();
    sdk.onStateUpdate(s => crowds?.observe(s));
    const safe = trackSafeSpot(pinnedStates(sdk));
    liveSafe = safe;
    try {
        if ('route' in job) {
            await runRouteJob(sdk, job.route, rate, safe);
            // However the route ended (a refusal too), the bot is left now.
            const done = job.route.result;
            if (done && routeEndLeaves(done.stop.kind, stopping()))
                job.route.result = await leaveRoute(sdk, done, safe, e => lastLegLog?.append(e));
        } else
            await runPlanLeg(sdk, job.plan.def, {
                bot: botName,
                dir,
                runsRoot: join(REPO_ROOT, 'conductor/runs'),
                file: job.plan.path,
                runStart,
                pace: paceKept(sdk),
                gains,
                ...(crowds && { crowds }),
                stops,
                tickRate: rate,
                digestEvery: args.digestEvery,
                safe,
                handles: planHandles,
                killed: () => !!resultLine.printed || killSignalled,
                onResult: r => {
                    ranResult = r;
                },
                epilogue: (r, append) => withEpilogue(sdk, r, safe, append, print),
                print,
                warn,
            });
    } finally {
        safe.stop();
    }
}

/** A plan of `specs` whose file is no longer what this process loaded, as the reason for a new one to take over. */
function changedPlan(specs: LegSpec[], plans: RouteRun['plans']): string | null {
    for (const spec of specs) {
        const loaded = plans.get(spec);
        if (!loaded) continue;
        try {
            if (readFileSync(loaded.path, 'utf8') !== loaded.source) return `${spec.name}: ${loaded.path} has changed`;
        } catch {
            // being written: asked again after the next leg
        }
    }
    return null;
}

/**
 * Never settles: a leg cut short by a signal hands nothing back to the route, whose RESULT is the signal path's. A
 * function declaration: runScript's job calls it before this line is reached.
 */
function killedLeg(): Promise<never> {
    return new Promise<never>(() => {});
}

/**
 * Runs the route's legs (runRoute) with live dependencies: each leg a plan run of its own (runPlanLeg), the bank opened
 * first when a pending leg's predicates read it, the journal line and a `LEG` line at each leg's end.
 */
async function runRouteJob(sdk: BotSDK, r: RouteRun, rate: TickRateSource, safe: SafeTracker): Promise<void> {
    // runRoute's first state read is not caught there: a lost client is a failed route here, with a RESULT.
    const first = readPinned(sdk);
    if (!first) {
        r.result = routeEnd('no world state from client', false);
        return;
    }
    const badClient = args.anyClient ? undefined : routeClientRefusal(mode, botName);
    const badGateway = args.anyGateway
        ? undefined
        : routeGatewayRefusal(env.server, deriveGatewayUrl(env.server), botName);
    const refusal = badClient ?? badGateway;
    if (refusal) {
        r.result = startRefusal(badClient ? 'client-settings' : 'gateway', r.def, botName, refusal, tickRateNow());
        return;
    }
    const xpRate = xpRateWatch();
    if (!args.anyXpRate) {
        const unwatch = sdk.onStateUpdate(s => {
            xpRate.observe(s);
            if (xpRate.settled()) unwatch();
        });
    }
    const failures = routeFailureLedger(routeFailuresPath(botName), r.def.name);
    // the code as this process loaded it
    sharedCode();
    const fingerprintOf = (spec: LegSpec) => legFingerprint(spec, r.plans.get(spec)?.source);
    // a leg refused repeat-failure is refused before the bank open too: nothing runs (the route's end still sees to the bot)
    // a reload asked for before this process loaded the code is answered by its start
    const reloaded = args.goOn && takeReload(reloadFile(botName));
    if (reloaded || args.looked) markLooked(deathsPath(botName));
    const deaths =
        args.goOn &&
        deathBook(sdk, {
            path: deathsPath(botName),
            code: codeHash(ROUTE_CODE_DIRS),
            warn,
            onDeath: death => print(`DEATH ${JSON.stringify(death)}`),
        });
    if (!args.retry && !args.goOn) {
        const block = repeatFailureBlock(r.def, routeView(first, null), {
            ...(args.from !== undefined && { from: args.from }),
            records: failures.records,
            // one that cannot be taken is '' here as in runRoute (which warns it in the RESULT)
            fingerprintOf: spec => {
                try {
                    return fingerprintOf(spec);
                } catch (e) {
                    console.error(
                        `run-task: route ${r.def.name}: leg ${spec.name}: fingerprint not taken: ${errMessage(e)}`,
                    );
                    return '';
                }
            },
        });
        if (block) {
            r.result = repeatRefusal(r.def, botName, block, tickRateNow());
            return;
        }
    }
    let bank = newAccountBank(sdk.getState()) ?? keptBank;
    if (bank === keptBank && bank) print('run-task: bank taken from the last run, not opened');
    let bankUnread: string | undefined;
    if (!bank && routeReadsBank(r.def, routeView(first, null), args.from)) {
        const opened = await openBankOnce(sdk, rate, safe, stops);
        if ('status' in opened) {
            r.result = bankOpenStopped(r.def.name, botName, opened, tickRateNow());
            return;
        }
        if ('bank' in opened) bank = opened.bank;
        else {
            bankUnread = opened.unread;
            print(`run-task: bank not read, going on: ${opened.unread}`);
        }
    }
    if (stopping()) return;
    const underAttack = () => {
        const s = readPinned(sdk);
        return !!s && (!!s.player?.combat.inCombat || attackers(s).length > 0);
    };
    // what each leg's log names its route by: stats.ts counts the legs of one runId as one route run
    const routeRunId = `${fileStamp()}-route-${r.def.name}`;
    /** `--go-on` plays on after a death: the last leg run's. */
    let died = false;
    const legRun = async (lr: LegRun): Promise<PlanResult> => {
        // Right after a respawn the death message is still of this tick and the combat flag still up: a run started then
        // ends `died` at once, a second death that never was. An unreadable state is the run's to report.
        if (died) await sdk.waitForTicks(RESPAWN_SETTLE_TICKS).catch(() => {});
        const result = await runLegPlan(lr);
        died = !!args.goOn && (result.code === 'died' || result.epilogue?.ended === 'died');
        return result;
    };
    const runLegPlan = async (lr: LegRun): Promise<PlanResult> => {
        const handles = newPlanLegHandles();
        const leg: NonNullable<RouteRun['leg']> = { run: lr, handles, held: null };
        r.leg = leg;
        const loaded = r.plans.get(lr.leg);
        let result: PlanResult;
        try {
            result = await runPlanLeg(sdk, lr.def, {
                bot: botName,
                dir,
                runsRoot: join(REPO_ROOT, 'conductor/runs'),
                route: { name: r.def.name, runId: routeRunId, leg: rowName(lr) },
                bank: lr.bank,
                purse: lr.purse,
                ...(lr.handover && { handover: lr.handover }),
                ...(lr.waitsOut && { waitsOut: lr.waitsOut }),
                ...(loaded && { file: loaded.path }),
                runStart,
                pace: paceKept(sdk),
                gains,
                ...(crowds && { crowds }),
                stops: lr.stops,
                tickRate: rate,
                digestEvery: args.digestEvery,
                safe,
                handles,
                killed: stopping,
                onResult: held => {
                    leg.held = held;
                },
                // As the plan path: the epilogue, then the floor check. A clean boundary (done, not under attack) runs none.
                // No logout after a done leg: the next one takes over, and after the last `leaveRoute` sees to the bot.
                epilogue: (res, append) =>
                    res.status !== 'done' || underAttack()
                        ? withEpilogue(sdk, res, safe, append, print, false, legMayLogOut(res, !!args.goOn))
                        : Promise.resolve(res),
                print,
                warn,
            });
        } catch (e) {
            if (stopping()) return killedLeg();
            handles.watchdog?.finish();
            r.leg = null;
            throw e;
        }
        // A kill (SIGTERM, SIGHUP or SIGINT) printed the route so far with this leg: it is not handed back to the route.
        if (stopping()) return killedLeg();
        const found = handles.watchdog?.finish() ?? [];
        r.leg = null;
        lastLegLog = handles.log;
        return found.length > 0 ? { ...result, watchdog: found } : result;
    };
    const restocks = args.goOn ? restockBook({ path: restocksPath(botName), warn, gains }) : null;
    routeBook = restocks;
    if (restocks) pinnedStates(sdk).onStateUpdate(s => restocks.seen(s.tick));
    try {
        r.result = await runRoute(r.def, {
            keptCounts: () => new Map(Object.entries(paceKept(sdk).kept().counts ?? {})),
            bot: botName,
            get tickMs() {
                return rate.get()?.tickMs;
            },
            get tickMsUnknown() {
                return rate.get()?.tickMsUnknown;
            },
            ...mode,
            get clock() {
                return rate.get()?.clock;
            },
            stops,
            ...(args.from !== undefined && { from: args.from }),
            plan: spec => {
                const loaded = r.plans.get(spec);
                if (!loaded) throw new Error(`leg "${spec.name}": its plan did not load`);
                return loaded.def;
            },
            readState: () => {
                const s = readPinned(sdk);
                if (!s) throw new Error('no world state from client');
                return s;
            },
            bank,
            ...(bankUnread !== undefined && { bankUnread }),
            ...(oldBank && { oldBank }),
            bankSeen: () => seenBank?.() ?? null,
            openBank: routeStops => openBankOnce(sdk, rate, safe, routeStops),
            runLeg: legRun,
            runPrep: legRun,
            // runRoute calls it as soon as the leg's runLeg returns, with nothing awaited between: a signal cannot
            // land after `r.leg` is cleared and before the leg is journaled
            appendJournal: (row: RouteLegRow, result: PlanResult) => {
                print(`LEG ${JSON.stringify(row)}`);
                journalLeg(`leg ${row.leg}`, result);
            },
            legMet: file => appendLegMet(file),
            legRefill: file => appendLegRefill(file),
            // each leg runs its own epilogue (runPlanLeg), before its floor check: none here
            killed: stopping,
            onKillable: soFar => {
                r.soFar = soFar;
            },
            writeStatus: status => {
                lastRouteStatus = status;
                writeRouteStatus(routeStatusPath(botName), status);
            },
            failures,
            fingerprintOf,
            ...(!args.notIronman && {
                ironman: ironmanWatch({ read: () => readIronmanStatus(env.webOrigin, env.username), warn }),
            }),
            xpRate,
            ...(args.retry && { retry: true }),
            ...(restocks && {
                goOn: {
                    ...(deaths && { deaths }),
                    restocks,
                    source: spec => r.plans.get(spec)?.source,
                    onPutOff: leg => print(`PUT-OFF ${JSON.stringify(leg)}`),
                    reload: specs => takeReload(reloadFile(botName), deaths) ?? changedPlan(specs, r.plans),
                },
            }),
            // the account's save at each leg boundary, for a runner to restart the leg from. A server
            // elsewhere gives none: asked, it would hold the first leg up for the request's whole timeout.
            ...(isLocalServer(env.server) && {
                saveBefore: async (leg: string, index: number) => {
                    const later = r.def.legs.slice(index + 1).map(l => l.name);
                    const path = await takeBeforeSave(env, botName, leg, { later });
                    print(`SAVE before-${leg} ${path}`);
                },
            }),
        });
    } catch (e) {
        if (stopping()) return;
        r.result = routeEnd(errMessage(e), false);
    }
}

/**
 * One of the route's bank opens (lib/route-bank.ts: before selection, and again before a later leg that needs it) as a
 * live task run of its own, with its log, recording and journal line; the epilogue follows a run that stops the route.
 */
async function openBankOnce(
    sdk: BotSDK,
    rate: TickRateSource,
    safe: SafeTracker,
    routeStops: StopCondition[],
): Promise<RouteBankOpen> {
    const task = await loadTask('bank');
    let bankRun: LiveRun | null = null;
    const runTask = async (
        def: typeof task,
        params: unknown,
        runStops: StopCondition[],
        observe?: (s: BotWorldState) => void,
    ) => {
        const live = openLiveRun(sdk, {
            dir,
            task: def.name,
            bot: botName,
            params,
            stops: runStops,
            tickRate: rate,
            runStart: runStart.pending,
            print,
            warn,
        });
        current = live;
        bankRun = live;
        const unwatch = observe && sdk.onStateUpdate(observe);
        try {
            live.append(sourceEvent(null));
            return await executeTask(def, {
                driver: live.driver,
                sinks: live.sinks,
                botName,
                runId: live.runId,
                logFile: live.logFile,
                ran: live.ran,
                rawParams: params,
                stops: runStops,
                tickRate: rate,
                runStart,
            });
        } finally {
            unwatch?.();
            try {
                live.close();
            } finally {
                current = null;
            }
        }
    };
    const opened = await openRouteBank({
        state: () => readPinned(sdk),
        stops: routeStops,
        // Out by a teleport the pack can cast, Lumbridge (no bank) last; the epilogue deals with what still attacks.
        // Not to be left: the route goes on from where the bot gets to.
        escape: async refused => {
            const s = sdk.getState();
            const spell = s && escapeSpell(s, RECOVERY_SPELLS);
            if (spell) journalLeg('bank open escape', await runTask(await loadTask('teleport'), { spell }, []));
            await withEpilogue(sdk, refused, safe, e => bankRun?.append(e), print, false, false);
        },
        leaveWilderness: async () => {
            // Edgeville bank, by a `travel` that asks for no food. Inline: a const beside this function is not yet
            // assigned when the route, run at the module's top level, gets here.
            const out = { to: { x: 3094, z: 3494, level: 0 }, tolerance: 3, wilderness: true, flee: true };
            const left = await runTask(await loadTask('travel'), out, routeStops);
            journalLeg('bank open way out', left);
            return left;
        },
        run: (params, bankStops, observe) => runTask(task, params, bankStops, observe),
        stopping,
    });
    journalLeg('bank open', opened.result);
    if ('status' in opened) await withEpilogue(sdk, opened.result, safe, e => bankRun?.append(e), print);
    return opened;
}

// Connection failure or an exception outside the engine still honours the RESULT contract.
const printed = emitResult(
    ('route' in job ? job.route.result : null) ??
        ranResult ??
        failure(
            run.error?.message ??
                `${args.route !== undefined ? 'route' : plan ? 'plan' : 'task'} did not produce a result`,
            run.duration,
        ),
);
// Exit explicitly, with the status's code, so nothing the run left pending keeps the process alive.
// After a signal (which printed the RESULT) the exits armed on the signal path end the process.
if (printed || printedEarly) process.exit(exitCode());
