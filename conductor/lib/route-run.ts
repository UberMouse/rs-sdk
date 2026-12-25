// Runs a route: each leg's gates, its preps, its plan, and what its end means for the route. Pure: every effect (reading the
// world, running a leg, the journal, the epilogue) is injected, so run-task.ts supplies the live ones and a test a scripted world.
import type { BotWorldState } from '../../sdk/types';
import { memoryDeaths, ROUTE_DEATHS } from './deaths';
import type { IronmanWatch } from './ironman-status';
import {
    failedPhase,
    failureBook,
    type FailureLedger,
    type LegFailure,
    repeatBlockReason,
    repeatReason,
    repeatsOut,
    rowName,
    type RunOf,
    UNTIL_UNMET,
} from './leg-failures';
import type { PlanDef, PlanResult, PlanView, Predicate } from './plan';
import type { PlanViewContext } from './plan/view';
import { lacksText, refillMs, RESTOCK_CODE, RESTOCK_TRIES, type RestockBook } from './restock';
import { effectivePlan, type Leg, type LegSpec, type PrepLeg, type RouteDef, taskLegPlan } from './route';
import type { RouteBankOpen } from './route-bank';
import { type LegChoice, legChoice, type WaitingLeg } from './route-choice';
import { coinsAhead, ownedCoins, pursePlanned, takes, untilOf } from './route-coins';
import { type GoOn, type LegEnd, playOn } from './route-go-on';
import { isQuest, midQuest } from './route-needs';
import {
    BANK_RESUME,
    CLIENT_GONE_CODE,
    clientGone,
    noWay,
    ranRow,
    REPEAT_RESUME,
    RESUME,
    type RouteLegRow,
    type RouteResult,
    type RouteStatus,
    type RouteStatusUpdate,
    type RouteStopKind,
    skippedRow,
    STATUS_IN_DOUBT_CODE,
} from './route-result';
import { legReadsBank, nextLeg, UNTIL_MET } from './route-start';
import { decide, known, routeView } from './route-view';
import { checkStops, describeStop, type StopCondition } from './stop';
import { BASE_TICK_MS, type TickRate, tickRateFields } from './tick-rate';
import { chebyshev, errMessage, findSkill, skillXpGained } from './util';
import { standsInWilderness } from './wilderness';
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
    waitsOut?: true;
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

/** An epilogue's action that changed the bank (lib/epilogue.ts, takeRecovery). */
const BANK_ACTION = /^(deposited|withdrew) /;
/** How far a run that found none may have moved the bot: one that got further away than that found a way, and failed on it. */
const SAME_PLACE = 16;
/**
 * How long such a run may have taken, preps apart. Of the recorded ones with no phase done, those that found none at once took 1 to 61
 * ticks, on Entrana 1 to 5; from 103 on they had walked or waited. A long one that costs no failure is asked again in every
 * process, and passes for work done in the supervisor's eyes, which then never pauses.
 */
const NO_WAY_TICKS = 100;
/**
 * `bank` moved on by a run's bankDelta (its bank as last seen open less as first seen open), with the items that went
 * below 0: the record lacked what the run took out, so it was wrong before the run.
 */
function withDelta(
    bank: ReadonlyMap<string, number>,
    delta: Record<string, number>,
): { bank: ReadonlyMap<string, number>; negative: string[] } {
    const next = new Map(bank);
    const negative: string[] = [];
    for (const [item, d] of Object.entries(delta)) {
        const n = (next.get(item) ?? 0) + d;
        if (n < 0) negative.push(`${item} ${n}`);
        if (n > 0) next.set(item, n);
        else next.delete(item);
    }
    return { bank: next, negative };
}

/** A state read failed on the route's normal path (the client is gone): the route ends `failed` with its rows. */
class StateReadFailed extends Error {
    override name = 'StateReadFailed';
}

/** Whether the run ended on one of the stops it was given (a cap), not on its own end. */
const capped = (lr: LegRun, r: PlanResult) => lr.stops.some(c => r.reason === `reached ${describeStop(c)}`);
const tileOf = (s: BotWorldState) => `${s.player?.worldX},${s.player?.worldZ}`;
const failKind = (s: RouteStatus): RouteStopKind => (s === 'stopped' ? 'cap' : s === 'stuck' ? 'stuck' : 'failed');
const failReason = (r: PlanResult) => (r.code ? `${r.code}: ${r.reason}` : r.reason);
/** The plan ended in a dead end the leg goes on after. */
const passes = (leg: Leg, r: PlanResult) => r.deadEnd !== undefined && !!leg.deadEnds?.includes(r.deadEnd);

/** The plan ended for want of what one of the leg's preps brings (PrepLeg.brings), and that prep is due on `v`. */
const isShortOf = (leg: Leg, r: PlanResult, v: PlanView) =>
    r.deadEnd !== undefined && !!leg.prep?.some(p => p.brings === r.deadEnd && known(p.until, v) === false);

/** The short ends in a row without XP that cost no try (isShortOf): one more is a leg that gets nowhere however much is fetched. */
const FLAT_REFILLS = 1;
/** Whether a run made the XP its plan is there for: any, of a plan that names no skill. */
const madeXp = ({ def }: LegRun, r: PlanResult): boolean =>
    (def.rateSkill ? (r.xpGained[def.rateSkill] ?? 0) : Object.values(r.xpGained).reduce((a, b) => a + b, 0)) > 0;

/** A plan's ran-out end as the route takes it when the leg goes on, for `why`: done, under no code. */
function legDone(r: PlanResult, why: string): PlanResult {
    const done: PlanResult = { ...r, status: 'done', reason: `${r.reason}; ${why}` };
    delete done.code;
    delete done.ranOut;
    return done;
}

/** Why the bank stays unread in a run with no way to open it. */
const NO_OPEN = 'this run cannot open it';

/** The route's `--until` as it applies to a leg starting now, or the reason one is already reached. */
function legStops(
    stops: StopCondition[],
    s: BotWorldState,
    xpBefore: Record<string, number>,
    elapsed: number,
): StopCondition[] | string {
    const hit = checkStops(stops, s, xpBefore, 0, elapsed);
    if (hit) return hit;
    return stops.map(c => {
        if (c.kind === 'ticks') return { ...c, ticks: c.ticks - elapsed };
        if (c.kind === 'xp') {
            const k = findSkill(s, c.skill);
            return { ...c, amount: c.amount - (k ? skillXpGained(k, xpBefore) : 0) };
        }
        return c;
    });
}

/**
 * The wait a run is to have for a shelf others emptied, counted; `used up` where it has had them all
 * (LegFailure.waitsUsed), null where none is due. One is when it ended short of its goal by the plan's own end, with
 * something sold out and not `enough` for the leg. Not in the Wilderness, nor in the middle of a quest but at the counter itself: nothing is played out there.
 */
function restockWait(
    book: RestockBook,
    {
        lr,
        r,
        v,
        leg,
        tickMs,
        killed,
    }: { lr: LegRun; r: PlanResult; v: PlanView; leg: Leg; tickMs: number; killed: boolean },
): { ms: number; why: string } | 'used up' | null {
    const row = rowName(lr);
    if (known(lr.leg.until, v) === true) {
        book.done(row);
        return null;
    }
    const { enough, waitFor, waits: limit } = lr.leg as Leg;
    const lacks = r.soldOut ?? [];
    book.looked(row, lacks);
    if (!lacks.length || capped(lr, r)) return null;
    // An `until` that hangs on a bank not read counts as unmet for a run that failed: behind a paid door no process
    // reads it, and the waits must end. One that ended done has the bank read next.
    if (r.status === 'done' && known(lr.leg.until, v) !== false) return null;
    const settled = enough && known(enough, v) === true && (!waitFor || known(waitFor, v) !== false);
    if (settled || (midQuest(leg, v) && !r.atCounter)) return null;
    if (standsInWilderness(v.state) || killed) return null;
    const nth = book.wait(row, { leg: leg.name, lacks, ...(r.bought && { bought: r.bought }) }, limit);
    // a lack from an earlier phase is not what it ended at; a wait that could not be written down is not used up
    if (nth === null) return r.atCounter && !book.left(row, limit) ? 'used up' : null;
    return {
        ms: refillMs(lacks, tickMs),
        why: `sold out: ${lacksText(lacks)}; wait ${nth} of ${limit ?? RESTOCK_TRIES} logged out`,
    };
}

/** Whether a run that took `ticks` did nothing for want of a way, and left the bot where it stood: the place is at fault, and the leg may be sound. */
const foundNoWay = (
    r: PlanResult,
    ticks: number,
    from: BotWorldState['player'],
    to: BotWorldState['player'],
): boolean =>
    r.status !== 'done' &&
    noWay(r.reason) &&
    ticks <= NO_WAY_TICKS &&
    !r.phases.some(p => p.statuses.done) &&
    !!from &&
    !!to &&
    from.level === to.level &&
    chebyshev({ x: from.worldX, z: from.worldZ }, { x: to.worldX, z: to.worldZ }) <= SAME_PLACE;

/**
 * Runs the route's pending legs in order and adds them up. Each leg: its `requires` (an unmet one stops the route
 * before anything acts), its preps whose `until` is unmet, then its plan; a leg whose `until` holds afterwards hands
 * over to the next. Any other end stops the route: a failed leg is never skipped (with `goOn`, it is put off).
 */
export async function runRoute(route: RouteDef, deps: RouteDeps): Promise<RouteResult> {
    if (deps.stops.some(c => c.kind === 'minutes'))
        throw new Error('route stops are game time: use ticks:<n>, not minutes');
    const { goOn, ironman, xpRate } = deps;
    const killed = () => !!deps.killed?.();

    // ---- the world, and the bank as the route knows it ----
    let bank: ReadonlyMap<string, number> | null = deps.bank ?? null;
    /** An epilogue moved things in or out of the bank, outside any run's bankDelta: no later leg is handed the record. */
    let bankStale = false;
    /** The tick of the last state read: what the kill path counts to when it cannot read one itself. */
    let lastSeen = 0;
    const readState = () => {
        let s: BotWorldState;
        try {
            s = deps.readState();
        } catch (e) {
            throw new StateReadFailed(errMessage(e), { cause: e });
        }
        lastSeen = s.tick;
        return s;
    };
    /** The purse of the leg being played (pursePlanned), as its start had it. */
    let purse: PlanView['purse'] = { need: 0, keep: 0 };
    const readView = () => routeView(readState(), bank, purse, deps.keptCounts?.(), deps.shelves);
    const first = readView();

    // ---- the RESULT as it stands ----
    const startTick = first.state.tick;
    const xpBefore = Object.fromEntries(first.state.skills.map(k => [k.name, k.experience]));
    const rows: RouteLegRow[] = [];
    const watchdog: string[] = [];
    const warnings: string[] = [];
    const warn = (line: string) => void warnings.push(line);
    if (deps.bankUnread !== undefined) warn(`bank not read before the route: ${deps.bankUnread}`);
    let lastTick = startTick;
    let idle = 0;
    /** Where the previous run ended; null before the first. */
    let lastEnd: number | null = null;
    /** Where the run in progress started. */
    let runStart = startTick;
    /** Which leg a `--go-on` route plays next; none without. */
    let choice: LegChoice | undefined;

    const result = (
        kind: RouteStopKind,
        status: RouteStatus,
        leg: string | null,
        reason: string,
        code?: string,
        resume: string = kind === 'repeat-failure' ? REPEAT_RESUME : RESUME,
    ): RouteResult => ({
        task: `route:${route.name}`,
        status,
        bot: deps.bot,
        ...tickRateFields(deps),
        stop: { kind, leg, reason, ...(code !== undefined && { code }), resume },
        legs: [...rows],
        ticks: lastTick - startTick,
        idleTicksBetweenLegs: idle,
        watchdog: [...watchdog],
        ...heldUp(),
        ...(warnings.length > 0 && { warnings: [...warnings] }),
    });
    function heldUp(): Pick<RouteResult, 'putOff' | 'waiting'> {
        const putOff = choice?.putOffs().map(p => p.said) ?? [];
        if (!choice || !putOff.length) return {};
        let waiting: WaitingLeg[] = [];
        try {
            waiting = choice.waiting();
        } catch {
            // the state cannot be read: a RESULT without who waits beats none
        }
        return { putOff, ...(waiting.length > 0 && { waiting }) };
    }
    deps.onKillable?.((reason, current) => {
        const r = result('killed', 'stopped', current ? (current.run.prepFor ?? current.run.leg.name) : null, reason);
        if (current) {
            // the signal path must print a RESULT whatever the client's state: fall back on the last tick read
            let now = lastSeen;
            try {
                now = Math.max(now, deps.readState().tick);
            } catch {
                // keep the last tick read
            }
            r.legs.push(ranRow(rowName(current.run), current.run.leg, current.result, Math.max(0, now - runStart)));
            r.ticks = Math.max(r.ticks, now - startTick);
        }
        return r;
    });

    // ---- what is written down on the way ----
    /** Whether a status write has failed: the first failure is warned, the rest would only repeat it. */
    let statusFailed = false;
    const writeStatus = async (update: RouteStatusUpdate) => {
        if (!deps.writeStatus) return;
        try {
            await deps.writeStatus(update);
        } catch (e) {
            if (!statusFailed) warn(`${update.legName}: route status not written: ${errMessage(e)}`);
            statusFailed = true;
        }
    };
    /** Whether a boundary save has failed: a hung engine would cost its fetch timeout at every boundary, so there are no more. */
    let saveFailed = false;
    const saveBefore = async (leg: string, index: number) => {
        if (!deps.saveBefore || saveFailed) return;
        try {
            await deps.saveBefore(leg, index);
        } catch (e) {
            warn(`${leg}: before-leg save not taken: ${errMessage(e)}`);
            saveFailed = true;
        }
    };
    const failures = failureBook({
        route,
        ledger: deps.failures,
        fingerprintOf: deps.fingerprintOf,
        goOn: goOn !== undefined,
        now: () => deps.wallNow?.() ?? Date.now(),
        view: readView,
        warn,
    });
    const deaths = goOn && (goOn.deaths ?? memoryDeaths());

    // ---- one run of a leg or prep ----
    /** How the leg being played has gone so far. */
    let going: Omit<LegEnd, 'stop'>;
    /** Its short ends since one of its runs last made XP. */
    let flatShorts = 0;
    /** The route's `--until` as it applies now, or the reason one is reached. */
    const stopsNow = (s: BotWorldState) => legStops(deps.stops, s, xpBefore, s.tick - startTick);
    /** A spec's own plan, as the route builds it. */
    const ownPlan = (spec: LegSpec): PlanDef => (spec.task ? taskLegPlan(spec) : deps.plan(spec));
    /** The leg run with the route's stops as they stand now, or a reached stop's reason. */
    const prepare = (spec: LegSpec, prepFor?: string): LegRun | string => {
        const s = readView().state;
        lastTick = s.tick;
        const routeStops = stopsNow(s);
        if (typeof routeStops === 'string') return routeStops;
        const eff = effectivePlan(ownPlan(spec), spec);
        const of: RunOf = { leg: spec, ...(prepFor && { prepFor }) };
        const isMoreToCome = pending.slice(pending.indexOf(spec as Leg) + 1).some(l => l.skip === undefined);
        return {
            ...of,
            def: eff.def,
            stops: [
                ...eff.stops,
                ...routeStops,
                ...(xpRate ? [{ kind: 'halt' as const, why: () => xpRate.wrong() }] : []),
            ],
            bank: bankStale ? null : bank,
            purse,
            ...((prepFor || isMoreToCome) && { handover: spec.until }),
            ...(goOn?.restocks?.left(rowName(of), (spec as Leg).waits) && { waitsOut: true as const }),
        };
    };
    /** Why the bank is not read, for what cannot be judged without it. */
    const unread = () => `bank not read (${unreadWhy ?? NO_OPEN})`;

    /**
     * Runs one leg or prep (of `route.legs[index]`) and records it; returns its result and the failure it leaves noted.
     * `unjudged`: it ran out of work and its `until` hangs on the unread bank, so it stays failed, and this ends the
     * stop's reason. `refills`: it ended short of what a prep brings, which is fetched at no cost. Nothing is awaited between the run's end and its journal line, a bank open included.
     */
    const run = async (
        lr: LegRun,
        index: number,
    ): Promise<{
        r: PlanResult;
        failure: LegFailure | null;
        unjudged: string;
        refills: boolean;
        restock?: RouteResult;
    }> => {
        const { tick: before, player: from } = readState();
        runStart = before;
        if (lastEnd !== null) idle += Math.max(0, before - lastEnd);
        const name = rowName(lr);
        const leg = route.legs[index]!;
        const status = { route: route.name, leg: index, legName: name, startTick: before, ...tickRateFields(deps) };
        await writeStatus({ ...status, status: 'running', updatedAtTick: before });
        let r = await (lr.prepFor ? deps.runPrep(lr) : deps.runLeg(lr));
        // asked at once, read when the next leg starts: the answer comes while this one is written down
        if (!lr.prepFor) ironman?.ask();
        if (bank && r.bankDelta) {
            const moved = withDelta(bank, r.bankDelta);
            bank = moved.bank;
            if (moved.negative.length)
                warn(`${name}: bank record went below 0 (${moved.negative.join(', ')}): it was wrong before the run`);
        } else if (!bank) bank = deps.bankSeen?.() ?? null;
        // the run's row and journal line are kept though the state after it cannot be read
        let v: PlanView | null = null;
        let lost: unknown = null;
        try {
            v = readView();
        } catch (e) {
            lost = e;
        }
        lastEnd = lastTick = v ? v.state.tick : before;
        const ticks = Math.max(0, lastEnd - before);

        // A plan with an `until` of its own that ran out of work has still done the leg's when that one holds.
        const met = v && r.ranOut ? known(lr.leg.until, v) : false;
        const unjudged =
            met === undefined && bank === null && r.status !== 'done' ? `; ${unread()}: could not judge the until` : '';
        const { enough, waits, wants } = lr.leg as Leg;
        const tickMs = tickRateFields(deps).tickMs ?? BASE_TICK_MS;
        const due =
            v && goOn?.restocks ? restockWait(goOn.restocks, { lr, r, v, leg, tickMs, killed: killed() }) : null;
        const refill = due === 'used up' ? null : due;
        if (refill) r = { ...legDone(r, refill.why), status: 'failed' };
        else if (met) r = legDone(r, "the leg's until holds");
        else if (passes(lr.leg, r)) r = legDone(r, 'the leg goes on after it');
        // a shop that sold short can leave its plan with nothing left to try
        else if (v && r.ranOut && enough && known(enough, v)) r = legDone(r, "the leg's enough holds");

        const isShort = v !== null && isShortOf(lr.leg, r, v);
        // a prep's own XP (the fishing) is none of the leg's
        if (!lr.prepFor && madeXp(lr, r)) flatShorts = 0;
        else if (isShort) flatShorts++;
        const refills = isShort && flatShorts <= FLAT_REFILLS;

        const row = ranRow(name, lr.leg, r, ticks);
        const goalMet = r.status === 'done' && v ? known(lr.leg.until, v) : undefined;
        // one played for another leg's coins is not to meet it
        if (goalMet !== undefined && (goalMet || purse.upTo === undefined)) row.goalMet = goalMet;
        rows.push(row);
        for (const w of r.watchdog ?? []) watchdog.push(`${name}: ${w}`);
        try {
            if (refills && r.logFile) await deps.legRefill?.(r.logFile);
        } catch (e) {
            warn(`${name}: refill not written down: ${errMessage(e)}`);
        }
        try {
            await deps.appendJournal(row, r);
        } catch (e) {
            warn(`${name}: journal line not written: ${errMessage(e)}`);
        }

        going.misplaced = foundNoWay(r, lastEnd - before, from, v?.state.player ?? null);
        // `--go-on`: the client's silence is no failure of the leg, and two bad lines are not a repeat
        const forWant =
            (waits !== undefined && !!r.soldOut?.length) || (r.deadEnd !== undefined && wants?.includes(r.deadEnd));
        const isFaultless =
            refill ||
            refills ||
            (goOn && (forWant || going.misplaced || clientGone(r.reason))) ||
            ironman?.unanswered();
        // neither is a kill, nor a cap the plan did not end `done`: the record stays as it was
        const isNoFailure = r.status !== 'done' && (isFaultless || killed() || capped(lr, r));
        if (refills && flatShorts === 0) await failures.madeWay(lr);
        const noted = isNoFailure ? null : await failures.noteEnd(lr, r, due === 'used up');
        if (noted) going.relogs = noted.relogs;
        await writeStatus({ ...status, status: r.status, endTick: lastEnd, updatedAtTick: lastEnd });
        if (!v) throw lost;

        if (r.status !== 'done' || deps.underAttack?.()) await deps.epilogue?.(r);
        bankStale ||= r.epilogue?.actions.some(a => BANK_ACTION.test(a)) ?? false;
        going.died ||= r.code === 'died' || r.epilogue?.ended === 'died';
        going.unfit = r.epilogue !== undefined && r.epilogue.ended !== 'safe' && r.epilogue.ended !== 'died';
        // a prep that got done is no way into the quest
        if (deaths && isQuest(leg))
            deaths.did(lr.prepFor ? [] : r.phases.filter(p => p.statuses.done).map(p => p.phase));
        const restock = refill && result('restock', 'failed', leg.name, refill.why, RESTOCK_CODE, RESUME);
        return {
            r,
            failure: noted?.record ?? null,
            unjudged,
            refills,
            ...(restock && { restock: { ...restock, stop: { ...restock.stop, waitMs: refill.ms } } }),
        };
    };
    /** The stop for a failed run whose record (FailureBook.noteEnd) has repeated out, else null. `unjudged` ends its reason. */
    const repeated = (lr: LegRun, r: PlanResult, rec: LegFailure | null, unjudged: string): RouteResult | null =>
        rec && repeatsOut(rec)
            ? result(
                  'repeat-failure',
                  r.status,
                  lr.prepFor ?? lr.leg.name,
                  `${repeatReason(rec, `${failedPhase(r)}: ${r.reason}`)}${unjudged}`,
                  r.code,
              )
            : null;

    /** The goal of a leg holds after a run of it that ended in a death: the run is on record as failed, so this is written down beside it. */
    const metAfterDeath = async (lr: LegRun, died: PlanResult, index: number): Promise<null> => {
        const r: PlanResult = { ...legDone(died, "the leg's until holds after it"), xpGained: {}, durationMs: 0 };
        const row = { ...ranRow(lr.leg.name, lr.leg, r, 0), timeShare: null, goalMet: true };
        rows.push(row);
        try {
            await deps.appendJournal(row, r);
            if (r.logFile) await deps.legMet?.(r.logFile);
        } catch (e) {
            warn(`${lr.leg.name}: journal line not written: ${errMessage(e)}`);
        }
        await failures.set(lr.leg.name, null);
        const at = { startTick: runStart, endTick: lastTick, updatedAtTick: lastTick, ...tickRateFields(deps) };
        await writeStatus({ route: route.name, leg: index, legName: lr.leg.name, status: 'done', ...at });
        going.ran = true;
        return null;
    };

    // ---- the bank opened, and predicates that hang on it ----
    /** Where the bank was last found out of reach, and why. */
    let unreadAt = deps.bankUnread !== undefined ? tileOf(first.state) : null;
    let unreadWhy = deps.bankUnread;
    /** Opens the bank while the record is null, unless from the tile it was refused on; a RouteResult stops the route. */
    async function openBank(leg: string): Promise<RouteResult | null> {
        if (bank || !deps.openBank) return null;
        const s = readState();
        if (tileOf(s) === unreadAt) return null;
        const routeStops = stopsNow(s);
        if (typeof routeStops === 'string') return result('cap', 'stopped', leg, routeStops);
        const opened = await deps.openBank(routeStops);
        lastTick = readState().tick;
        if ('bank' in opened) bank = opened.bank;
        else if ('unread' in opened) {
            unreadAt = tileOf(readState());
            unreadWhy = opened.unread;
            warn(`${leg}: bank not read: ${opened.unread}`);
        } else return result(failKind(opened.status), opened.status, leg, opened.reason);
        return null;
    }
    /**
     * A route predicate (`what`, of leg `leg`) on the state now. One that hangs on the unread bank has the bank read
     * first, and stops the route when that cannot be done: nothing is run, skipped or ended on a guess.
     */
    async function judge(
        leg: string,
        p: Predicate,
        what: string,
    ): Promise<{ met: boolean; view: PlanView } | { stop: RouteResult }> {
        let view = readView();
        let met = decide(p, view);
        if (met === undefined) {
            const stop = await openBank(leg);
            if (stop) return { stop };
            view = readView();
            met = decide(p, view);
        }
        if (met === undefined && deps.oldBank) {
            met = decide(p, routeView(view.state, deps.oldBank, purse, deps.keptCounts?.(), deps.shelves));
            if (met !== undefined) warn(`${what}: judged by an old bank record: ${unreadWhy ?? NO_OPEN}`);
        }
        if (met !== undefined) return { met, view };
        const reason = `${unread()}: cannot judge ${what} without it`;
        return { stop: result('failed', 'failed', leg, reason, undefined, BANK_RESUME) };
    }

    // ---- a leg, from its gates to its goal ----
    /** The leg being worked on, for a stop the loop cannot attribute otherwise. */
    let current: string | null = null;
    const killedAt = (leg: Leg) => (killed() ? result('killed', 'stopped', leg.name, 'killed') : null);
    /** The stop for an account that has lost its Iron Man status, else null. */
    async function statusLost(leg: string | null, waitMs?: number): Promise<RouteResult | null> {
        const why = await ironman?.lost(waitMs);
        return why ? result('ironman-lost', 'failed', leg, why, 'ironman-lost') : null;
    }

    /** Plays one leg (playToEnd); an XP rate found wrong in it, or a purchase too risky, ends the route however it ended. */
    async function playLeg(leg: Leg): Promise<LegEnd> {
        flatShorts = 0;
        going = { ran: false, died: false, unfit: false, misplaced: false, relogs: false, earned: false };
        ironman?.legStarts();
        const stop = await playToEnd(leg);
        const end = (as: RouteResult | null): LegEnd => ({ ...going, stop: as });
        if (stop && (stop.stop.kind === 'killed' || stop.stop.kind === 'ironman-lost')) return end(stop);
        const risk = ironman?.atRisk();
        if (risk) return end(result('ironman-at-risk', 'failed', leg.name, risk, 'ironman-at-risk'));
        const wrong = xpRate?.wrong();
        if (wrong) return end(result('xp-rate', 'failed', leg.name, wrong, 'xp-rate'));
        const isInDoubt = stop && stop.stop.kind !== 'cap' && stop.stop.code !== 'died' && ironman?.unanswered();
        return end(isInDoubt ? { ...stop, stop: { ...stop.stop, code: STATUS_IN_DOUBT_CODE } } : stop);
    }

    /** Plays one leg, its preps first; null once it is done (or left out), else the stop it ends in. */
    async function playToEnd(leg: Leg): Promise<RouteResult | null> {
        const index = route.legs.indexOf(leg);
        current = leg.name;
        if (leg.skip !== undefined) {
            rows.push(skippedRow(leg, leg.skip));
            return null;
        }
        const { ifBare } = leg;
        if (
            ifBare &&
            deps.from !== leg.name &&
            !goOn?.restocks?.isBare(ifBare.at, ifBare.item) &&
            !(ifBare.begun && known(ifBare.begun, readView()) === true)
        ) {
            rows.push(skippedRow(leg, `${ifBare.at} did not find ${ifBare.item} sold out for good`));
            return null;
        }
        const over = killedAt(leg) ?? (await statusLost(leg.name));
        if (over) return over;
        // the record is handed to the leg's plan too, so a leg that reads the bank has it opened even when decided
        if (legReadsBank(leg)) {
            const noBank = await openBank(leg.name);
            if (noBank) return noBank;
        }
        const untilWhat = `leg "${leg.name}" until`;
        const start = await judge(leg.name, untilOf(pending, leg, choice?.isBehind), untilWhat);
        if ('stop' in start) return start.stop;
        lastTick = start.view.state.tick;
        if (start.met) {
            rows.push(skippedRow(leg, UNTIL_MET));
            return null;
        }
        purse = {
            ...pursePlanned(pending, leg, start.view, choice?.isBehind),
            ahead: coinsAhead(pending, leg, start.view),
            others: coinsAhead(pending, leg, start.view) - takes(leg, start.view),
        };
        const upTo = choice?.upTo;
        if (upTo !== undefined) purse.upTo = upTo;
        await saveBefore(leg.name, index);
        const killedMeanwhile = killedAt(leg);
        if (killedMeanwhile) return killedMeanwhile;
        const unmet: string[] = [];
        for (const [k, p] of Object.entries(leg.requires ?? {})) {
            const gate = await judge(leg.name, p, `leg "${leg.name}" requires "${k}"`);
            if ('stop' in gate) return gate.stop;
            if (!gate.met) unmet.push(k);
        }
        if (unmet.length) return result('requires-unmet', 'failed', leg.name, `requires ${unmet.join(', ')}`);

        for (const prep of leg.prep ?? []) {
            const stop = await playPrep(leg, prep, index);
            if (stop) return stop;
        }

        const killedInPrep = killedAt(leg);
        if (killedInPrep) return killedInPrep;
        let lr = prepare(leg);
        if (typeof lr === 'string') return result('cap', 'stopped', leg.name, lr);
        let ran = await run(lr, index);
        let restarts = leg.restartsOnDeath ?? 0;
        while (!killed()) {
            const died = ran.r.code === 'died';
            if (!died && !ran.refills) break;
            if (died && (restarts-- <= 0 || (deaths && (deaths.count >= ROUTE_DEATHS || deaths.refuses(leg.name)))))
                break;
            // the death may have taken what the leg was for (the ghasts' pouch), or what its preps brought: all asked again
            const still = await judge(leg.name, untilOf(pending, leg, choice?.isBehind), untilWhat);
            if ('stop' in still) return still.stop;
            if (still.met) return metAfterDeath(lr, ran.r, index);
            for (const prep of leg.prep ?? []) {
                const stop = await playPrep(leg, prep, index);
                if (stop) return stop;
            }
            const killedAgain = killedAt(leg);
            if (killedAgain) return killedAgain;
            const again = prepare(leg);
            if (typeof again === 'string') break;
            lr = again;
            ran = await run(lr, index);
        }
        // The last death it may have can have ended it too; no bank is opened to find out. Only for a leg that is played again
        // after one: another's until may hold just because the death took what it needs (power-amulet and the Dramen staff).
        if (
            leg.restartsOnDeath &&
            ran.r.code === 'died' &&
            !killed() &&
            known(untilOf(pending, leg, choice?.isBehind), readView()) === true
        )
            return metAfterDeath(lr, ran.r, index);
        const { r, failure, unjudged, restock } = ran;
        going.ran = true;
        if (restock) return restock;
        if (r.status !== 'done') {
            const rerun = repeated(lr, r, failure, unjudged);
            if (rerun) return rerun;
            // out of work short of the leg's goal: the same finding as a plan that ended done short of it
            if (!r.ranOut) return result(failKind(r.status), r.status, leg.name, failReason(r), r.code);
            // unjudged: whether the until holds is not known, so it is not called unmet
            const short = `plan ran out of work with the leg's until ${unjudged ? 'unjudged' : 'unmet'}: ${r.reason}${unjudged}`;
            return result('leg-incomplete', r.status, leg.name, short, r.code);
        }
        const end = await judge(leg.name, leg.until, untilWhat);
        if ('stop' in end) return end.stop;
        if (end.met || passes(leg, r)) return null;
        going.earned = upTo !== undefined && ownedCoins(end.view) >= upTo;
        if (going.earned) return null;
        if (leg.enough) {
            const part = await judge(leg.name, leg.enough, `leg "${leg.name}" enough`);
            if ('stop' in part) return part.stop;
            if (part.met) return null;
        }
        if (capped(lr, r)) return result('cap', 'stopped', leg.name, r.reason);
        return result('leg-incomplete', 'failed', leg.name, `plan ended done with the leg's until unmet: ${r.reason}`);
    }

    /** Runs one prep of `leg` unless its `until` holds; null once it does, else the stop it ends in. */
    async function playPrep(leg: Leg, prep: PrepLeg, index: number): Promise<RouteResult | null> {
        const what = `prep "${prep.name}"`;
        const untilPrep = `leg "${leg.name}" ${what} until`;
        const row = rowName({ leg: prep, prepFor: leg.name });
        const before = await judge(leg.name, prep.until, untilPrep);
        if ('stop' in before) return before.stop;
        if (before.met) {
            if (failures.get(row)?.phase === UNTIL_UNMET) await failures.set(row, null);
            return null;
        }
        const over = killedAt(leg);
        if (over) return over;
        const lr = prepare(prep, leg.name);
        if (typeof lr === 'string') return result('cap', 'stopped', leg.name, lr);
        const prev = failures.get(row);
        const { r, failure, unjudged, restock } = await run(lr, index);
        if (restock) return restock;
        // out of work short of its until is the same finding as done short of it, unless the until is unjudged
        if (r.status !== 'done' && (!(r.ranOut && !unjudged) || failure?.waitsUsed))
            return (
                repeated(lr, r, failure, unjudged) ??
                result('prep-failed', r.status, leg.name, `${what}: ${failReason(r)}${unjudged}`, r.code)
            );
        const end = await judge(leg.name, prep.until, untilPrep);
        if ('stop' in end) return end.stop;
        if (end.met) return null;
        if (capped(lr, r)) {
            // a cap is no failure: the record stays as it was (noteEnd cleared it as done)
            if (prev) await failures.set(row, prev);
            return result('cap', 'stopped', leg.name, `${what}: ${r.reason}`);
        }
        const rec = await failures.noteUnmet(lr, r, prev, readView(), !!ironman?.unanswered());
        const why = `${r.reason}; ${rec.unmet!.detail}`;
        if (repeatsOut(rec))
            return result('repeat-failure', r.status, leg.name, repeatReason(rec, `${rec.phase}: ${why}`), r.code);
        const ended = r.ranOut ? 'ran out of work' : 'ended done';
        return result(
            'prep-failed',
            r.status === 'done' ? 'failed' : r.status,
            leg.name,
            `${what} ${ended} with its until unmet: ${why}`,
            r.code,
        );
    }

    // ---- the route, leg by leg ----
    const { skipped, pending } = nextLeg(route.legs, first, deps.from);
    // every pending leg's plan builds before any runs: a missing plan or a requires clash refuses the route untouched
    for (const leg of pending.filter(l => l.skip === undefined))
        for (const spec of [leg, ...(leg.prep ?? [])]) effectivePlan(ownPlan(spec), spec);
    const refused = await refusal();
    if (refused) return refused;
    for (const s of skipped) rows.push(skippedRow(s.leg, s.reason));
    try {
        const ended = await playAll();
        // a client that went, or an error thrown (below), is a crash in the leg for all the RESULT says
        if (ended.stop.code !== CLIENT_GONE_CODE) goOn?.restocks?.said();
        return ended;
    } catch (e) {
        if (!(e instanceof StateReadFailed)) throw e;
        return result('failed', 'failed', current, `state read failed: ${e.message}`);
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
        const lost = await statusLost(null, IRONMAN_START_WAIT_MS);
        if (lost) return lost;
        const notLive = await ironman?.notLive();
        if (notLive) return result('ironman-not-live', 'failed', null, notLive, 'ironman-not-live');
        if (goOn && deaths) {
            choice = legChoice({
                route,
                pending,
                skipped,
                from: deps.from,
                view: readView,
                sources: { plan: ownPlan, ...(goOn.source && { source: goOn.source }) },
                failures,
                deaths,
                restocks: goOn.restocks,
                warn,
            });
            return playOn({
                goOn,
                choice,
                deaths,
                view: readView,
                playLeg,
                killed,
                stopsReached: () => typeof stopsNow(readState()) === 'string',
                failuresKept: failures.isKept,
                readBank: openBank,
                allDone,
                noneLeft,
                result,
            });
        }
        for (const leg of pending) {
            const { stop } = await playLeg(leg);
            if (stop) return stop;
        }
        return allDone();
    }
    /** The route is at its end with no leg under way: its ticks count up to now. */
    function noneLeft(): void {
        current = null;
        lastTick = readView().state.tick;
    }
    async function allDone(): Promise<RouteResult> {
        const lost = await statusLost(null, IRONMAN_START_WAIT_MS);
        if (lost) return lost;
        noneLeft();
        return result('complete', 'done', null, 'every leg done or skipped');
    }
}
