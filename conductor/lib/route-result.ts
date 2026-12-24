// What a route reports: its RESULT and the rows in it, its status between legs, and the codes and words it ends with.
import { NO_BANK_REACHED } from './banks';
import { type Epilogue, needsEpilogue } from './epilogue';
import type { FloorResult } from './floor-check';
import { type RepeatBlock, repeatBlockReason } from './leg-failures';
import type { PlanResult } from './plan';
import { type LegSpec, legTarget, type RouteDef } from './route';
import type { PutOffLeg, WaitingLeg } from './route-choice';
import type { TaskStatus } from './task';
import { type TickRate, tickRateFields } from './tick-rate';
import type { TimeShareResult } from './time-share';

/** One row of the route RESULT's `legs`: a leg or prep run, or a leg left out. */
export interface RouteLegRow {
    /** The leg's name; a prep's is `<leg>/<prep>`. */
    leg: string;
    plan: string | null;
    status: TaskStatus | 'skipped';
    ticks: number;
    /** Idle inside the leg is the plan's own (its timeShare); the route counts the gaps between legs. */
    ticksIdle: 0;
    runId: string | null;
    logFile: string | null;
    reason: string;
    /**
     * A `done` run's: whether the spec's `until` held after it. False: the route goes on short of the leg's goal (`enough`,
     * `deadEnds`). Absent when it could not be judged (the bank unread).
     */
    goalMet?: boolean;
    xpGained: Record<string, number>;
    timeShare: TimeShareResult | null;
    /** The plan's (TaskResult.ran); absent where it is not known, and for a leg left out. */
    ran?: Record<string, number>;
    floorCheck?: FloorResult;
    /** The plan's own prep end (PlanEndCode), when that ended it. */
    code?: string;
}

export type RouteStopKind =
    | 'complete'
    | 'failed'
    | 'stuck'
    | 'requires-unmet'
    | 'leg-incomplete'
    | 'cap'
    | 'killed'
    | 'prep-failed'
    | 'repeat-failure'
    // `--go-on` only (RouteDeps.goOn): legs are put off or wait for one that is, and nothing else is left to play
    | 'put-off'
    // `--go-on` only: the code has changed (a put-off leg's plan, or someone asked), and a new process has to load it
    | 'reload'
    // `--go-on` only: the leg wants what a shelf has run out of, to be waited for logged out (lib/restock.ts)
    | 'restock'
    // `--go-on` only: the leg gained nothing for too long (lib/gain-watch.ts) and is to be tried once more after a new login
    | 'relog'
    // the account has lost its Iron Man status (RouteDeps.ironman): for good, so nothing is played on
    | 'ironman-lost'
    // it still has it, but what it has to buy next could cost it (RouteDeps.ironman): for a person to look at
    | 'ironman-at-risk'
    // the server never answers for the account from the live world (RouteDeps.ironman): nothing ran
    | 'ironman-not-live'
    // the game client runs without a setting the route is timed with (lib/client-settings.ts): nothing ran
    | 'client-settings'
    // a server elsewhere is played through a gateway that is not on this machine (lib/client-settings.ts): nothing ran
    | 'gateway'
    // the server pays XP at another rate than the plans count on (RouteDeps.xpRate): for good, like ironman-lost
    | 'xp-rate';

export type RouteStatus = TaskStatus | 'stopped';

/** The route RESULT: one per process, after every leg's own. */
export interface RouteResult extends TickRate {
    task: string;
    status: RouteStatus;
    bot: string;
    /** What the end-of-route safety step did (lib/epilogue.ts), when it did anything. */
    epilogue?: Epilogue;
    stop: {
        kind: RouteStopKind;
        leg: string | null;
        reason: string;
        /** The plan end code of the run that stopped the route (a prep gap), when it had one. */
        code?: string;
        resume: string;
        /** A `restock` stop's: how long the shelf takes. */
        waitMs?: number;
    };
    legs: RouteLegRow[];
    /** Game ticks from the first state read to the last. */
    ticks: number;
    /** Game ticks between one leg run's end and the next one's start (epilogue, selection, prep checks). */
    idleTicksBetweenLegs: number;
    /** Each leg's watchdog findings, prefixed with the leg's name. */
    watchdog: string[];
    /** The legs a `--go-on` route has put off and not done since, and those waiting for them; absent when none. */
    putOff?: PutOffLeg[];
    waiting?: WaitingLeg[];
    /** The legs of a `--go-on` route this process ran that ended in a death; absent when none. */
    deaths?: number;
    /** What went wrong around the legs without stopping the route (a journal line not written); absent when none. */
    warnings?: string[];
}

/** What the route reports at each leg or prep start and end (RouteDeps.writeStatus; lib/route-status.ts writes it). */
export interface RouteStatusUpdate extends TickRate {
    route: string;
    /** The leg's index in the route's `legs`; a prep's is its leg's. */
    leg: number;
    /** The run's row name: the leg's, `<leg>/<prep>` for a prep. */
    legName: string;
    /** `running` from its start, then its plan's end status. */
    status: 'running' | TaskStatus;
    startTick: number;
    /** At its end only. */
    endTick?: number;
    /** The tick this update is as of. */
    updatedAtTick: number;
}

/**
 * The route's last status, once its RESULT is out (lib/route-status.ts writes it in place of the leg's): a reader tells
 * a route that has ended, however it ended (a kill included), from one whose leg still reads `running`.
 */
export interface RouteEndStatus extends TickRate {
    route: string;
    routeEnded: RouteStopKind;
    routeStatus: RouteStatus;
    /** The RESULT's `stop.leg` and `stop.reason`. */
    stopLeg: string | null;
    reason: string;
    /** The last leg or prep status written before the end; null when none ran. */
    lastLeg: RouteStatusUpdate | null;
}

/** The end status for a route's RESULT, given the last leg status the route wrote. */
export const routeEndStatus = (result: RouteResult, lastLeg: RouteStatusUpdate | null): RouteEndStatus => ({
    route: result.task.replace(/^route:/, ''),
    routeEnded: result.stop.kind,
    routeStatus: result.status,
    stopLeg: result.stop.leg,
    reason: result.stop.reason,
    ...tickRateFields(result),
    lastLeg,
});

export const skippedRow = (spec: LegSpec, reason: string): RouteLegRow => ({
    leg: spec.name,
    plan: legTarget(spec),
    status: 'skipped',
    ticks: 0,
    ticksIdle: 0,
    runId: null,
    logFile: null,
    reason,
    xpGained: {},
    timeShare: null,
});
export const ranRow = (name: string, spec: LegSpec, r: PlanResult, ticks: number): RouteLegRow => ({
    leg: name,
    plan: legTarget(spec),
    status: r.status,
    ticks,
    ticksIdle: 0,
    runId: r.runId,
    logFile: r.logFile,
    reason: r.reason,
    xpGained: r.xpGained,
    timeShare: r.timeShare ?? null,
    ...(r.ran && { ran: r.ran }),
    ...(r.floorCheck && { floorCheck: r.floorCheck }),
    ...(r.code !== undefined && { code: r.code }),
});
/** The ends no leg caused and no new start mends (a gateway: only an edit of bot.env does): nothing is played on. */
export const ENDS_FOR_GOOD: readonly string[] = [
    'ironman-lost',
    'ironman-at-risk',
    'xp-rate',
    'gateway',
] satisfies RouteStopKind[];

export const RESUME = 'rerun the same command';
/** What the RESULT says to do after a `repeat-failure`: the command as it is would fail the same way again. */
export const REPEAT_RESUME =
    'do not rerun the same command unchanged: fix the plan or task (a changed file gets a fresh try), or rerun with --retry';

/**
 * The stop code of a `--go-on` route that deaths ended: ROUTE_DEATHS of them since somebody looked, or fewer and no leg
 * left that they do not hold back.
 */
export const DEATHS_CODE = 'deaths';
/** The stop code of a `--go-on` route ended by FAILED_IN_A_ROW with legs still to play. */
export const FAILED_IN_A_ROW_CODE = 'failed-in-a-row';
/** The stop code of a `--go-on` route ended because the client stopped or left. */
export const CLIENT_GONE_CODE = 'client-gone';
/** The stop code of a leg that could not buy as the server did not say what earlier purchases saved: no fault of the leg. */
export const STATUS_IN_DOUBT_CODE = 'status-in-doubt';
/** The stops only the server can end, by an answer it does not give now: a new start is worth little for a while. */
export const NO_ANSWER_CODES: readonly string[] = [STATUS_IN_DOUBT_CODE, 'ironman-not-live' satisfies RouteStopKind];
/** What a run says that found no way from where the bot stood: the walk's `no-path` and `no-connector`, and no bank to walk to. */
const NO_WAY = /\bNo path to \(|\bNo connector from level /;
/** Of those the one that is the leg's own fault, a wrong target: no path leads to it from anywhere. */
const BLOCKED = 'destination tile is blocked';
/** Whether a run ended for want of a way from where the bot stood. */
export const noWay = (reason: string) =>
    (NO_WAY.test(reason) && !reason.includes(BLOCKED)) || reason.includes(NO_BANK_REACHED);
/** Whether a run ended with the client stopped or gone. */
export const clientGone = (reason: string) => !needsEpilogue({ status: 'failed', reason }, true);
/** The resume of a `--go-on` route with nothing left to play. */
export const PUT_OFF_RESUME = 'fix the legs named (a changed plan is tried again), then rerun the same command';
/** The resume of a stop on an unread bank: the same command from where the bot stands would stop the same way. */
export const BANK_RESUME = 'move the bot within reach of a bank, then rerun';

/** The RESULT of a route that played no leg. */
const nothingRan = (route: RouteDef, bot: string, stop: RouteResult['stop'], rate?: TickRate): RouteResult => ({
    task: `route:${route.name}`,
    status: 'failed',
    bot,
    ...tickRateFields(rate),
    stop,
    legs: [],
    ticks: 0,
    idleTicksBetweenLegs: 0,
    watchdog: [],
});

/** The RESULT of a route refused `repeat-failure` before it started (the CLI's check before the bank open), as runRoute's own refusal. */
export const repeatRefusal = (route: RouteDef, bot: string, block: RepeatBlock, rate?: TickRate): RouteResult =>
    nothingRan(
        route,
        bot,
        { kind: 'repeat-failure', leg: block.leg, reason: repeatBlockReason(block), resume: REPEAT_RESUME },
        rate,
    );

/** The RESULT of a route refused for how it would be played (lib/client-settings.ts). */
export const startRefusal = (
    kind: 'client-settings' | 'gateway',
    route: RouteDef,
    bot: string,
    reason: string,
    rate?: TickRate,
): RouteResult => nothingRan(route, bot, { kind, leg: null, reason, resume: RESUME }, rate);
