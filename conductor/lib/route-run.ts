// Runs a route: its legs in order, or, with `--go-on`, whichever can be played (route-go-on.ts). One leg is route-leg.ts's.
// Pure: every effect (reading the world, running a leg, the journal, the epilogue) is injected, so run-task.ts supplies
// the live ones and a test a scripted world.
import type { BotWorldState } from '../../sdk/types';
import { memoryDeaths } from './deaths';
import type { IronmanWatch } from './ironman-status';
import { failureBook, type FailureLedger, repeatBlockReason, type RunOf } from './leg-failures';
import type { PlanDef, PlanResult, PlanView, Predicate } from './plan';
import type { PlanViewContext } from './plan/view';
import { effectivePlan, type LegSpec, type RouteDef } from './route';
import type { RouteBankOpen } from './route-bank';
import { legChoice } from './route-choice';
import { type GoOn, playOn } from './route-go-on';
import { RouteJudge } from './route-judge';
import { LegPlayer, ownPlan } from './route-leg';
import { RouteRecord } from './route-record';
import { CLIENT_GONE_CODE, type RouteLegRow, type RouteResult, type RouteStatusUpdate } from './route-result';
import { nextLeg } from './route-start';
import { RouteWorld, StateReadFailed } from './route-world';
import type { StopCondition } from './stop';
import type { TickRate } from './tick-rate';
import type { XpRateWatch } from './xp-rate';

/** One leg or prep to run: the effective plan and the stops it gets. */
export interface LegRun extends RunOf {
    def: PlanDef;
    stops: StopCondition[];
    /** The bank as the route knows it at the run's start (RouteDeps.bank, moved on by each run's bankDelta); null unknown. */
    bank: ReadonlyMap<string, number> | null;
    /** `PlanView.purse` of the leg (a prep's is its leg's). */
    purse: PlanView['purse'];
    /** RunPlanOptions.handover: the run's own `until`, when the route has more to run after it. */
    handover?: Predicate;
    /** RunPlanOptions.waitsOut: the leg's waits for sold-out shelves are not used up. */
    waitsOut?: true | 'again';
}

/** The route's first and last look at the account's status wait for the answer: no leg is held up by it. */
const IRONMAN_START_WAIT_MS = 5_000;

export interface RouteDeps extends TickRate {
    bot: string;
    /** The plan a `plan` or `draft` leg names, as loaded and linted by the caller (task legs are built here). */
    plan(spec: LegSpec): PlanDef;
    /** The world now. The route reads it through routeView with the bank record it holds (`bank`). */
    readState(): BotWorldState;
    /** The counts plans keep over their runs (`PlanDef.keptCounts`), as they are now; none when absent. */
    keptCounts?(): ReadonlyMap<string, number>;
    /** The shelves as last seen, for a leg whose goal hangs on what a shop holds; none when absent. */
    shelves?: PlanViewContext['shelves'];
    /**
     * The bank as seen open before the route starts (the bank open the caller makes when routeReadsBank), null
     * when not opened. The route owns it from then on: after each run it adds the run's `bankDelta` (the bank changes
     * only while open, so the plan's first sight of it is this record), so a leg `until` on a bank count sees what the
     * leg banked. A bank first seen inside a run is taken from `bankSeen`: a delta is not a record. The record is only as exact
     * as the plan's bank memory (the list last seen open): a stack withdrawn in the tick the bank closed can still
     * read as banked.
     */
    bank?: ReadonlyMap<string, number> | null;
    /**
     * The bank open again, under `stops`: called while the record is null, before a leg that reads the bank and before
     * a predicate that hangs on it is judged (the open before the route found no bank within reach, or the route had no
     * leg reading it then).
     */
    openBank?(stops: StopCondition[]): Promise<RouteBankOpen>;
    /**
     * Why the open before the route read no bank from where the bot stands: not tried again until it has moved, and
     * said by a stop for a predicate that cannot be judged without it.
     */
    bankUnread?: string;
    /**
     * A bank seen once that may have changed since (lib/bank-record.ts `old`). It only answers a predicate that cannot
     * be judged otherwise, where no bank can be opened: a leg run a second time beats a route that stands still. No
     * plan is given it.
     */
    oldBank?: ReadonlyMap<string, number>;
    /** The bank as a run of this route has seen it open, null when none has or it is in doubt: asked while the record is null. */
    bankSeen?(): ReadonlyMap<string, number> | null;
    /**
     * Runs the leg's plan and returns its own result. A kill mid-leg is not returned here: the caller's signal path
     * prints `soFar` (onKillable) instead, since a plan result ended by a kill would stop the route `failed`.
     */
    runLeg(run: LegRun): Promise<PlanResult>;
    runPrep(run: LegRun): Promise<PlanResult>;
    /** Called at each leg or prep end, before anything else runs. A throw is kept as a RESULT warning, not raised. */
    appendJournal(row: RouteLegRow, result: PlanResult): void | Promise<void>;
    /** The leg of this plan log is over, though its last run failed (metAfterDeath). */
    legMet?(logFile: string): void | Promise<void>;
    /** The run of this plan log ended short of what a prep brings, and the route fetches it: called before `appendJournal`. */
    legRefill?(logFile: string): void | Promise<void>;
    /** The safety epilogue: after a run that did not end `done`, or one that did with the bot under attack. */
    epilogue?(result: PlanResult): void | Promise<void>;
    underAttack?(): boolean;
    /** The route-level `--until`: game ticks and XP count from the route's start, levels are absolute. */
    stops: StopCondition[];
    /** Start at this leg (`--from`). */
    from?: string;
    /** Whether the process has been told to stop; checked between runs. */
    killed?(): boolean;
    /**
     * Called once, before the route acts, with a function that adds up the route so far as a `killed` stop, `current`
     * (the leg run in progress, as its own kill path reports it) counted as its last row. It emits nothing.
     */
    onKillable?(soFar: (reason: string, current?: { run: LegRun; result: PlanResult }) => RouteResult): void;
    /** Reports the run in progress at each leg or prep start and end. A throw is kept as a RESULT warning, not raised. */
    writeStatus?(status: RouteStatusUpdate): void | Promise<void>;
    /** The wall clock, for LegFailure.refusedTill (default: Date.now). */
    wallNow?(): number;
    /** The repeat-failure ledger; none keeps no record and refuses nothing. */
    failures?: FailureLedger;
    /** A fingerprint of what a leg or prep runs (its plan, draft or task file and params); '' when absent. */
    fingerprintOf?(spec: LegSpec): string;
    /** The account's Iron Man status, asked for at the start and after each leg: lost, the route stops. None: not checked. */
    ironman?: IronmanWatch;
    /** The server's XP rate as the first drops show it: another than the plans count on ends the leg and the route. */
    xpRate?: XpRateWatch;
    /** `--retry`: a leg the ledger blocks runs, its count reset to 0. */
    retry?: boolean;
    /**
     * `--go-on`: a leg that fails is put off and the route plays on with the legs after it that need nothing it gives
     * (lib/route-needs.ts). It is tried again after each leg done since, until its ledger record says PROGRESS_CEILING
     * failures. Absent, the first failed leg stops the route.
     */
    goOn?: GoOn;
    /**
     * Called at each leg boundary (not a prep's), before the leg's `requires` are read, once per leg run: the place to
     * keep the account's state as `before-<leg>` (run-task: tools/lib/leg-saves.ts), so a runner can
     * restart the leg from its real predecessor state. A throw is kept as a RESULT warning, not raised.
     */
    saveBefore?(leg: string, index: number): void | Promise<void>;
}

/**
 * Runs the route's pending legs in order and adds them up. Each leg: its `requires` (an unmet one stops the route
 * before anything acts), its preps whose `until` is unmet, then its plan; a leg whose `until` holds afterwards hands
 * over to the next. Any other end stops the route: a failed leg is never skipped (with `goOn`, it is put off).
 */
export async function runRoute(route: RouteDef, deps: RouteDeps): Promise<RouteResult> {
    if (deps.stops.some(c => c.kind === 'minutes'))
        throw new Error('route stops are game time: use ticks:<n>, not minutes');
    const { goOn, ironman } = deps;
    const world = new RouteWorld(deps);
    const { first, view } = world;
    const record = new RouteRecord(route, deps, world);
    const { result, warn } = record;
    deps.onKillable?.((reason, current) => record.killed(reason, current));
    const failures = failureBook({
        route,
        ledger: deps.failures,
        fingerprintOf: deps.fingerprintOf,
        goOn: goOn !== undefined,
        now: () => deps.wallNow?.() ?? Date.now(),
        view,
        warn,
    });
    const deaths = goOn && (goOn.deaths ?? memoryDeaths());
    const { skipped, pending } = nextLeg(route.legs, first, deps.from);
    const judge = new RouteJudge(deps, world, record);
    const legs = new LegPlayer({ route, deps, world, record, judge, failures, deaths, pending });

    // every pending leg's plan builds before any runs: a missing plan or a requires clash refuses the route untouched
    for (const leg of pending.filter(l => l.skip === undefined))
        for (const spec of [leg, ...(leg.prep ?? [])]) effectivePlan(ownPlan(deps, spec), spec);
    const refused = await refusal();
    if (refused) return refused;
    for (const s of skipped) record.skip(s.leg, s.reason);
    try {
        const ended = await playAll();
        // a client that went, or an error thrown (below), is a crash in the leg for all the RESULT says
        if (ended.stop.code !== CLIENT_GONE_CODE) goOn?.restocks?.said();
        return ended;
    } catch (e) {
        if (!(e instanceof StateReadFailed)) throw e;
        return result('failed', 'failed', legs.current, `state read failed: ${e.message}`);
    }

    /**
     * The `repeat-failure` refusal of a rerun, before anything acts (no row, no journal line): the leg that would run
     * now, or one of its preps that would, repeated out (repeatsOut), and its plan has not
     * changed since. `--retry` resets that record to 0 instead, and the leg runs.
     */
    async function refusal(): Promise<RouteResult | null> {
        const block = failures.block(route, first, deps.from);
        if (!block) return null;
        // with goOn the leg is put off when its turn comes
        if (!deps.retry) return goOn ? null : result('repeat-failure', 'failed', block.leg, repeatBlockReason(block));
        for (const { row, rec } of block.rows) {
            const { waitsUsed: _, refusedTill: __, ...rest } = rec;
            await failures.set(row, { ...rest, count: 0, progressedRuns: 0 });
        }
        return null;
    }

    async function playAll(): Promise<RouteResult> {
        ironman?.ask();
        const lost = await legs.statusLost(null, IRONMAN_START_WAIT_MS);
        if (lost) return lost;
        const notLive = await ironman?.notLive();
        if (notLive) return result('ironman-not-live', 'failed', null, notLive, 'ironman-not-live');
        if (!goOn || !deaths) {
            for (const leg of pending) {
                const { stop } = await legs.play(leg);
                if (stop) return stop;
            }
            return allDone();
        }
        const choice = legChoice({
            route,
            pending,
            skipped,
            from: deps.from,
            view,
            sources: { plan: spec => ownPlan(deps, spec), ...(goOn.source && { source: goOn.source }) },
            failures,
            deaths,
            restocks: goOn.restocks,
            warn,
        });
        record.choice = choice;
        return playOn({
            goOn,
            choice,
            deaths,
            warn,
            view,
            playLeg: legs.play,
            killed: () => !!deps.killed?.(),
            stopsReached: () => typeof world.stopsNow(world.state()) === 'string',
            failuresKept: failures.isKept,
            readBank: judge.openBank,
            allDone,
            noneLeft,
            result,
        });
    }
    /** The route is at its end with no leg under way: its ticks count up to now. */
    function noneLeft(): void {
        legs.current = null;
        record.lastTick = view().state.tick;
    }
    async function allDone(): Promise<RouteResult> {
        const lost = await legs.statusLost(null, IRONMAN_START_WAIT_MS);
        if (lost) return lost;
        noneLeft();
        return result('complete', 'done', null, 'every leg done or skipped');
    }
}
