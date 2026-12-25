// One process of run-task.ts as it goes: what it was asked, what it has open and what it has come to, for all who end it: its own
// end (run-task.ts), the epilogue (epilogue.ts), a signal (kill.ts) and the route (route.ts). It says what the RESULT is of a run
// that never gave one, was killed, or was a route cut short, and prints the one RESULT line.
import { join } from 'node:path';
import type { BotSDK } from '../../../sdk/index';
import type { BotWorldState } from '../../../sdk/types';
import { pinnedStates } from '../../core/drivers/live';
import type { BankRecorder } from '../bank-record';
import type { ClientMode } from '../client-settings';
import type { CrowdFeed } from '../crowd-feed';
import type { RunStart } from '../engine/run';
import type { SafeTracker } from '../epilogue/safe-spot';
import type { Signal } from './signals';
import { type BotEnv, REPO_ROOT } from '../env';
import { inPeril } from '../exposure';
import { GainWatch } from '../gain-watch';
import { appendRunLine, describeCommand } from '../journal';
import { paceRecordPath, paceStore } from '../pace-record';
import { type PlanDef, planParams, type PlanResult } from '../plan';
import { rowName } from '../leg-failures';
import { newPlanLegHandles, type PlanLegHandles } from '../plan-leg';
import type { RestockBook } from '../restock';
import type { LegSpec, RouteDef } from '../route';
import type { LegRun } from '../route-run';
import { RESUME, type RouteResult, type RouteStatusUpdate, routeEndStatus } from '../route-result';
import { routeStatusPath, writeRouteStatus } from '../route-status';
import {
    emitResult,
    errorResult,
    type LegPlan,
    type LiveRun,
    type Printable,
    type ResultBase,
    ResultLine,
    type RunArgs,
    runsDir,
} from '../run-cli';
import { appendRouteEnd } from '../runs';
import type { TaskResult } from '../task';
import { tickRateFields, type TickRateSource } from '../tick-rate';
import { errMessage, totalXp } from '../util';

/** The state now, read as the drivers read it (pinOf): the combat flags in server ticks. */
export const readPinned = (sdk: BotSDK) => pinnedStates(sdk).getState();

export const warn = (msg: string): void => console.error(`run-task: ${msg}`);

/** A route's RESULT (or its `--check` report), not a task's or a plan's. */
const isRouteResult = (r: Printable): r is Exclude<Printable, TaskResult> => 'legs' in r;

export type LoadedPlan = { def: PlanDef; path: string };

/** The route being run: its per-leg values in place of the plan run's process-wide ones. */
export interface RouteRun {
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

export class RunSession {
    readonly startedAt = Date.now();
    readonly resultLine = new ResultLine();
    readonly bot: string;
    /** The bot's folder of logs. */
    readonly dir: string;
    /** The bot's server and account; read once the signal handlers are in place. */
    env!: BotEnv;
    /** The plan being run, once its file has loaded. */
    plan: LoadedPlan | null = null;
    /** The route, once its file and its legs' plans have loaded. */
    route: RouteRun | null = null;
    /** What the plan run has open (its log, watchdog, running phase, kill totals); a route's legs each have their own. */
    readonly planHandles: PlanLegHandles = newPlanLegHandles();
    /** The log of the route's last leg or prep run, which takes the route-end epilogue's events. */
    lastLegLog: PlanLegHandles['log'] = null;
    /** What a `--go-on` route keeps for the processes after this one: told of a signal at once, as its RESULT may not come. */
    routeBook: RestockBook | null = null;
    /** The last leg status written to the route's status file. */
    lastRouteStatus: RouteStatusUpdate | null = null;
    /** The engine's tick length, measuring from the start of the job (the run does not wait for it). */
    tickRate: TickRateSource | undefined;
    /** The client's settings: known at once, so a result made before the measurement has it. */
    mode: ClientMode = {};
    /** The task run (a route's bank open included), until it is closed. */
    current: LiveRun | null = null;
    /** What the run produced, once it has. */
    ranResult: TaskResult | undefined;
    /** The bot is connected: from here on its account is the run's to keep safe. */
    connected = false;
    /** A SIGTERM or SIGHUP that came before that, served once connected (kill.ts). */
    signalled: Signal | null = null;
    /** The run is being ended from outside it (kill.ts endsAnywhere), and its epilogue is the signal path's. */
    ending = false;
    /** The signal path (kill the run, epilogue, RESULT, exit), once begun; the script waits for it before returning. */
    signalFlow: Promise<void> | null = null;
    /** What the signal path will print, set before its epilogue starts: a second signal prints it too. */
    signalResult: Printable | null = null;
    /** The game tick the script, or the route's run now playing (startRun), began at: a death since then makes the epilogue skip (the state is a respawn). */
    startTick: number | null = null;
    /** This process is one run: its first task run switches off the prayers an earlier, killed one left on. */
    readonly runStart: RunStart = { pending: true };
    /** The bank as the last process left it, where it still holds (lib/bank-record.ts). */
    keptBank: ReadonlyMap<string, number> | null = null;
    /** The bank of some process before, which may have changed since (BankRecorder.old). */
    oldBank: ReadonlyMap<string, number> | null = null;
    /** The bank as this process has seen it (BankRecorder.seen). */
    seenBank: BankRecorder['seen'] | null = null;
    crowds: CrowdFeed | undefined;
    /** How long the bot has gained nothing, over the route's legs; tools/supervise.ts reads the lines. */
    readonly gains = new GainWatch(line => this.print(`NO-GAIN ${JSON.stringify(line)}`));

    constructor(readonly args: RunArgs) {
        this.bot = args.bot;
        this.dir = runsDir(args.bot);
    }

    /** The run's console lines; none once the RESULT is printed, which must stay the last stdout line. */
    readonly print = (line: string): void => {
        if (!this.resultLine.printed) console.log(line);
    };

    /** The run is being stopped: a kill signal, or a RESULT already printed (SIGINT prints it at once). */
    readonly stopping = (): boolean => this.ending || !!this.resultLine.printed;

    exitCode(): 0 | 1 {
        return this.resultLine.printed?.status === 'done' ? 0 : 1;
    }

    /** The tick rate as far as it is known now. */
    tickRateNow() {
        return tickRateFields({ ...this.tickRate?.get(), ...this.mode });
    }

    /** What the run in progress has open: the plan's, or the route's running leg's. */
    legHandles(): PlanLegHandles | null {
        return this.args.route !== undefined ? (this.route?.leg?.handles ?? null) : this.planHandles;
    }

    /** The task run in progress: the task's, the plan's phase, or a route's bank open. */
    running(): LiveRun | null {
        return this.current ?? this.legHandles()?.current ?? null;
    }

    /** Where an event of the run's end goes: the log of what is running, else its plan's, else the route's last leg's. */
    append(): (event: Record<string, unknown>) => void {
        const log = this.running() ?? this.legHandles()?.log ?? this.lastLegLog;
        return log?.append ?? (() => {});
    }

    /** Where a plan keeps what it measured of a crowded spot (lib/pace-record.ts). */
    paceKept(sdk: BotSDK) {
        return paceStore({
            path: paceRecordPath(this.bot),
            server: this.env.server ?? '',
            xp: () => {
                const s = sdk.getState();
                return s && s.skills.length > 0 ? totalXp(s) : undefined;
            },
            warn,
        });
    }

    /** What every plan run of this process is given (lib/plan-leg.ts), a plan's own or a route leg's. */
    planSettings(sdk: BotSDK, tickRate: TickRateSource, safe: SafeTracker) {
        return {
            bot: this.bot,
            dir: this.dir,
            runsRoot: join(REPO_ROOT, 'conductor/runs'),
            runStart: this.runStart,
            pace: this.paceKept(sdk),
            gains: this.gains,
            ...(this.crowds && { crowds: this.crowds }),
            tickRate,
            digestEvery: this.args.digestEvery,
            safe,
            unsafeEnd: (s: BotWorldState) => inPeril(s, safe.attacks?.()),
            killed: this.stopping,
            print: this.print,
            warn,
        };
    }

    /** Prints the RESULT line, unless one is printed; writes what belongs to it. True when it printed. */
    emit(result: Printable): boolean {
        // A route's legs journal themselves as they end, and its own `watchdog` holds their findings.
        if (isRouteResult(result)) {
            const printed = this.resultLine.print(result);
            if (printed && !('check' in result)) this.writeRouteEnd(result);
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
        const found = this.planHandles.watchdog?.finish() ?? [];
        return emitResult(found.length > 0 ? { ...result, watchdog: found } : result, {
            resultLine: this.resultLine,
            runsDir: this.dir,
            isPlan: this.args.plan !== null,
            journal: this.args.journal && { ...this.args.journal, command: describeCommand(this.args) },
        });
    }

    /**
     * The route's end over its status file, once runRoute has started here (a process refused before then, a second
     * controller among them, must not end the status of a route another process runs). A failure only warns.
     */
    private writeRouteEnd(result: RouteResult): void {
        if (!this.route?.soFar) return;
        // a repeat-failure refusal ran nothing: the file keeps the last run's leg and fingerprint
        if (result.stop.kind === 'repeat-failure' && this.lastRouteStatus === null) return;
        try {
            writeRouteStatus(routeStatusPath(this.bot), routeEndStatus(result, this.lastRouteStatus));
        } catch (e) {
            console.error(`run-task: route status not written: ${errMessage(e)}`);
        }
    }

    /** Who the result of a run that never produced one is for. */
    private resultBase(): ResultBase {
        const tick = this.tickRateNow();
        // a route leg killed before its plan started counts as the route's
        if (this.args.route !== undefined) return { task: this.routeTask(), bot: this.bot, params: {}, ...tick };
        if (this.plan)
            return { task: `plan:${this.plan.def.name}`, bot: this.bot, params: planParams(this.plan.def), ...tick };
        // A plan that never loaded is named by the file asked for.
        if (this.args.plan !== null) return { task: `plan:${this.args.plan}`, bot: this.bot, params: {}, ...tick };
        return { task: this.args.task, bot: this.bot, params: this.args.params, ...tick };
    }

    /**
     * The result of a run that never produced one. A plan's has no phase totals: it never got as far as
     * running one (a killed plan that did adds up its own, through `killPlan`).
     */
    runFailure(
        reason: string,
        durationMs = Date.now() - this.startedAt,
        log: { runId: string; logFile: string } | null = null,
    ): TaskResult | PlanResult {
        const result = errorResult(this.resultBase(), reason, durationMs, log);
        return this.args.plan !== null || this.args.route !== undefined
            ? { ...result, phases: [], recent: [] }
            : result;
    }

    /** The route's name, or the file asked for while it has not loaded. */
    private routeTask(): string {
        return `route:${this.route?.def.name ?? this.args.route}`;
    }

    /**
     * A route RESULT for a route that ended without its own: the legs so far when it had started (a `killed` stop
     * becomes `failed`, status `error`, for anything but a kill), else none.
     */
    routeEnd(reason: string, killed: boolean, current?: { run: LegRun; result: PlanResult }): RouteResult {
        const soFar = this.route?.soFar?.(reason, current);
        const tick = this.tickRateNow();
        const base: RouteResult = soFar ?? {
            task: this.routeTask(),
            status: 'stopped',
            bot: this.bot,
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
    failure(reason: string, durationMs?: number): Printable {
        return this.args.route !== undefined ? this.routeEnd(reason, false) : this.runFailure(reason, durationMs);
    }

    /** A second signal, while the first one's epilogue goes on: the RESULT as the run holds it, if it holds one. */
    emitHeld(): void {
        const held = this.signalResult ?? this.ranResult;
        if (held) this.emit(held);
    }

    /** Prints the RESULT line for a run that never produced one, and exits. */
    bail(reason: string, code = 1): never {
        this.emit(this.failure(reason));
        process.exit(code);
    }

    /**
     * A killed run's result, written to the logs of the run (or the plan and its running phase) unless
     * they hold their own; a log takes one result, so the run's own, coming later, is dropped. A plan's
     * carries its totals so far, the cut phase run counted as `error`, so stats keeps its XP and runs.
     * For a route it is the running leg's (a plan's), which the route's RESULT counts as its last row.
     */
    killedResult(reason: string): TaskResult | PlanResult {
        const run = this.current;
        if (this.args.plan === null && this.args.route === undefined)
            return run?.kill(reason, Date.now() - this.startedAt) ?? this.runFailure(reason);
        const h = this.legHandles();
        // a route's bank open is a task run of its own
        run?.kill(reason);
        h?.current?.kill(reason);
        const log = h?.log ?? null;
        const killed = h?.killPlan?.(reason) ?? this.runFailure(reason, undefined, log && !log.ended ? log : null);
        log?.append({ type: 'result', ...killed });
        return killed;
    }

    /** A route run's journal line (`what` names it: `leg <row name>`, or `bank open`): at its end, or on the kill path. */
    journalLeg(what: string, result: TaskResult): void {
        if (!this.args.journal) return;
        try {
            appendRunLine(result, {
                objective: this.args.journal.objective || (this.route?.def.name ?? ''),
                file: this.args.journal.file,
                command: `${describeCommand(this.args)} (${what})`,
            });
        } catch (e) {
            console.error(`run-task: journal not written: ${errMessage(e)}`);
        }
    }

    /**
     * A route killed now: the leg in progress (if any) is killed as a plan run is (or, once its plan has ended, keeps the
     * result it holds), journaled, and counted as the route's last row; a route with its own result keeps it.
     */
    routeKilled(reason: string, killed = true): RouteResult {
        if (this.route?.result) return this.route.result;
        const leg = this.route?.leg;
        if (!leg) {
            this.current?.kill(reason);
            return this.routeEnd(reason, killed);
        }
        const result = leg.held ?? this.killedResult(reason);
        this.journalLeg(`leg ${rowName(leg.run)}`, result);
        const found = leg.handles.watchdog?.finish() ?? [];
        const out = this.routeEnd(reason, killed, { run: leg.run, result: result as PlanResult });
        out.watchdog.push(...found.map(w => `${leg.run.leg.name}: ${w}`));
        return out;
    }
}
