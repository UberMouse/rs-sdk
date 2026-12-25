// Plays one leg of a route: its gates, its preps, its plan, and what the end of each run means for the leg. Null is a leg
// that is done or left out; anything else is the stop it ends in, which ends the route or, with `--go-on`, puts the leg off.
import { type DeathBook, ROUTE_DEATHS } from './deaths';
import {
    failedPhase,
    type FailureBook,
    type LegFailure,
    repeatReason,
    repeatsOut,
    rowName,
    type RunOf,
    UNTIL_UNMET,
} from './leg-failures';
import type { PlanDef, PlanResult, PlanView } from './plan';
import { RESTOCK_CODE } from './restock';
import { effectivePlan, type Leg, type LegSpec, type PrepLeg, type RouteDef, taskLegPlan } from './route';
import { coinsAhead, ownedCoins, pursePlanned, takes, untilOf } from './route-coins';
import type { LegEnd } from './route-go-on';
import { failKind, RouteJudge } from './route-judge';
import { capped, FLAT_REFILLS, foundNoWay, isShortOf, legDone, madeXp, passes, restockWait } from './route-leg-ends';
import { isQuest } from './route-needs';
import type { RouteRecord } from './route-record';
import { clientGone, ranRow, RESUME, type RouteResult, STATUS_IN_DOUBT_CODE } from './route-result';
import type { LegRun, RouteDeps } from './route-run';
import { legReadsBank, UNTIL_MET } from './route-start';
import { known } from './route-view';
import type { RouteWorld } from './route-world';
import { BASE_TICK_MS, tickRateFields } from './tick-rate';

/** An epilogue's action that changed the bank (epilogue/recovery.ts, takeRecovery). */
const BANK_ACTION = /^(deposited|withdrew) /;

const failReason = (r: PlanResult) => (r.code ? `${r.code}: ${r.reason}` : r.reason);

/** A spec's own plan, as the route builds it. */
export const ownPlan = (deps: Pick<RouteDeps, 'plan'>, spec: LegSpec): PlanDef =>
    spec.task ? taskLegPlan(spec) : deps.plan(spec);

/** One run of a leg or prep, as it is written down. */
interface Ran {
    /** The run that was played. */
    lr: LegRun;
    r: PlanResult;
    /** The failure it leaves noted. */
    failure: LegFailure | null;
    /** It ran out of work and its `until` hangs on the unread bank, so it stays failed, and this ends the stop's reason. */
    unjudged: string;
    /** It ended short of what a prep brings, which is fetched at no cost. */
    refills: boolean;
    /** It is played again once a sold-out shelf is full. */
    restock?: RouteResult;
}

const NOT_GONE = { ran: false, died: false, unfit: false, misplaced: false, relogs: false, earned: false };

export class LegPlayer {
    /** The leg being worked on, for a stop the route cannot attribute otherwise. */
    current: string | null = null;
    /** How the leg being played has gone so far. */
    private going: Omit<LegEnd, 'stop'> = { ...NOT_GONE };
    /** Its short ends since one of its runs last made XP. */
    private flatShorts = 0;

    constructor(
        private readonly o: {
            route: RouteDef;
            deps: RouteDeps;
            world: RouteWorld;
            record: RouteRecord;
            judge: RouteJudge;
            failures: FailureBook;
            /** With `--go-on`: the route's deaths. */
            deaths: DeathBook | undefined;
            /** The legs left to play as the route starts, in its order. */
            pending: Leg[];
        },
    ) {}

    /** Plays one leg (playToEnd); an XP rate found wrong in it, or a purchase too risky, ends the route however it ended. */
    readonly play = async (leg: Leg): Promise<LegEnd> => {
        const { deps, record } = this.o;
        const { ironman, xpRate } = deps;
        this.flatShorts = 0;
        this.going = { ...NOT_GONE };
        ironman?.legStarts();
        const stop = await this.playToEnd(leg);
        const end = (as: RouteResult | null): LegEnd => ({ ...this.going, stop: as });
        if (stop && (stop.stop.kind === 'killed' || stop.stop.kind === 'ironman-lost')) return end(stop);
        const risk = ironman?.atRisk();
        if (risk) return end(record.result('ironman-at-risk', 'failed', leg.name, risk, 'ironman-at-risk'));
        const wrong = xpRate?.wrong();
        if (wrong) return end(record.result('xp-rate', 'failed', leg.name, wrong, 'xp-rate'));
        const isInDoubt = stop && stop.stop.kind !== 'cap' && stop.stop.code !== 'died' && ironman?.unanswered();
        return end(isInDoubt ? { ...stop, stop: { ...stop.stop, code: STATUS_IN_DOUBT_CODE } } : stop);
    };

    /** The stop for an account that has lost its Iron Man status, else null. */
    async statusLost(leg: string | null, waitMs?: number): Promise<RouteResult | null> {
        const { deps, record } = this.o;
        const why = await deps.ironman?.lost(waitMs);
        return why ? record.result('ironman-lost', 'failed', leg, why, 'ironman-lost') : null;
    }

    private async playToEnd(leg: Leg): Promise<RouteResult | null> {
        const { route, world, record, judge } = this.o;
        const index = route.legs.indexOf(leg);
        this.current = leg.name;
        const why = this.leftOut(leg);
        if (why !== null) {
            record.skip(leg, why);
            return null;
        }
        const over = this.killedAt(leg) ?? (await this.statusLost(leg.name));
        if (over) return over;
        // the record is handed to the leg's plan too, so a leg that reads the bank has it opened even when decided
        if (legReadsBank(leg)) {
            const noBank = await judge.openBank(leg.name);
            if (noBank) return noBank;
        }
        const start = await this.isMet(leg);
        if ('stop' in start) return start.stop;
        record.lastTick = start.view.state.tick;
        if (start.met) {
            record.skip(leg, UNTIL_MET);
            return null;
        }
        world.purse = this.purseFor(leg, start.view);
        await record.saveBefore(leg.name, index);
        const barred = this.killedAt(leg) ?? (await this.unmetRequires(leg)) ?? (await this.playPreps(leg, index));
        if (barred) return barred;
        const lr = this.killedAt(leg) ?? this.prepare(leg);
        if (typeof lr === 'string') return record.result('cap', 'stopped', leg.name, lr);
        if ('stop' in lr) return lr;
        const ran = await this.playUntilOver(leg, lr, index);
        return ran && 'r' in ran ? this.endOf(leg, ran) : ran;
    }

    /** Why a leg is not played whatever the world shows; null for one that may be. */
    private leftOut(leg: Leg): string | null {
        if (leg.skip !== undefined) return leg.skip;
        const { deps, world } = this.o;
        const { ifBare } = leg;
        if (
            !ifBare ||
            deps.from === leg.name ||
            deps.goOn?.restocks?.isBare(ifBare.at, ifBare.item) ||
            (ifBare.begun && known(ifBare.begun, world.view()) === true)
        )
            return null;
        return `${ifBare.at} did not find ${ifBare.item} sold out for good`;
    }

    /** Whether the leg's `until` holds, by what the legs behind it still take. */
    private isMet(leg: Leg) {
        return this.o.judge.judge(leg.name, this.untilOf(leg), `leg "${leg.name}" until`);
    }

    private untilOf(leg: Leg) {
        return untilOf(this.o.pending, leg, this.o.record.choice?.isBehind);
    }

    private purseFor(leg: Leg, v: PlanView): PlanView['purse'] {
        const { pending, record } = this.o;
        const { choice } = record;
        const ahead = coinsAhead(pending, leg, v);
        return {
            ...pursePlanned(pending, leg, v, choice?.isBehind),
            ahead,
            others: ahead - takes(leg, v),
            ...(choice?.upTo !== undefined && { upTo: choice.upTo }),
        };
    }

    private async unmetRequires(leg: Leg): Promise<RouteResult | null> {
        const { judge, record } = this.o;
        const unmet: string[] = [];
        for (const [k, p] of Object.entries(leg.requires ?? {})) {
            const gate = await judge.judge(leg.name, p, `leg "${leg.name}" requires "${k}"`);
            if ('stop' in gate) return gate.stop;
            if (!gate.met) unmet.push(k);
        }
        return unmet.length
            ? record.result('requires-unmet', 'failed', leg.name, `requires ${unmet.join(', ')}`)
            : null;
    }

    private async playPreps(leg: Leg, index: number): Promise<RouteResult | null> {
        for (const prep of leg.prep ?? []) {
            const stop = await this.playPrep(leg, prep, index);
            if (stop) return stop;
        }
        return null;
    }

    /**
     * Runs the leg, and again after a death it may have or once what it ran short of is fetched. The last run; a stop; or
     * null where the leg's goal holds after a death.
     */
    private async playUntilOver(leg: Leg, first: LegRun, index: number): Promise<Ran | RouteResult | null> {
        const { deaths, world } = this.o;
        const killed = () => !!this.o.deps.killed?.();
        let ran = await this.run(first, index);
        let restarts = leg.restartsOnDeath ?? 0;
        while (!killed()) {
            const died = ran.r.code === 'died';
            if (!died && !ran.refills) break;
            // a player's kill: the leg waits out its mark (route-go-on.ts)
            if (died && deaths?.byPlayer()) break;
            if (died && (restarts-- <= 0 || (deaths && (deaths.count >= ROUTE_DEATHS || deaths.refuses(leg.name)))))
                break;
            // the death may have taken what the leg was for (the ghasts' pouch), or what its preps brought: all asked again
            const still = await this.isMet(leg);
            if ('stop' in still) return still.stop;
            if (still.met) return this.metAfterDeath(ran, index);
            const stop = (await this.playPreps(leg, index)) ?? this.killedAt(leg);
            if (stop) return stop;
            const again = this.prepare(leg);
            if (typeof again === 'string') break;
            ran = await this.run(again, index);
        }
        // The last death it may have can have ended it too; no bank is opened to find out. Only for a leg that is played again
        // after one: another's until may hold just because the death took what it needs (power-amulet and the Dramen staff).
        const mayBeMet = leg.restartsOnDeath && ran.r.code === 'died' && !killed();
        return mayBeMet && known(this.untilOf(leg), world.view()) === true ? this.metAfterDeath(ran, index) : ran;
    }

    /** What the leg's last run makes of the leg. */
    private async endOf(leg: Leg, ran: Ran): Promise<RouteResult | null> {
        const { world, judge, record } = this.o;
        const { lr, r, unjudged, restock } = ran;
        this.going.ran = true;
        if (restock) return restock;
        if (r.status !== 'done') {
            const rerun = this.repeated(ran);
            if (rerun) return rerun;
            // out of work short of the leg's goal: the same finding as a plan that ended done short of it
            if (!r.ranOut) return record.result(failKind(r.status), r.status, leg.name, failReason(r), r.code);
            // unjudged: whether the until holds is not known, so it is not called unmet
            const short = `plan ran out of work with the leg's until ${unjudged ? 'unjudged' : 'unmet'}: ${r.reason}${unjudged}`;
            return record.result('leg-incomplete', r.status, leg.name, short, r.code);
        }
        const end = await judge.judge(leg.name, leg.until, `leg "${leg.name}" until`);
        if ('stop' in end) return end.stop;
        if (end.met || passes(leg, r)) return null;
        const { upTo } = world.purse;
        this.going.earned = upTo !== undefined && ownedCoins(end.view) >= upTo;
        if (this.going.earned) return null;
        if (leg.enough) {
            const part = await judge.judge(leg.name, leg.enough, `leg "${leg.name}" enough`);
            if ('stop' in part) return part.stop;
            if (part.met) return null;
        }
        if (capped(lr, r)) return record.result('cap', 'stopped', leg.name, r.reason);
        const reason = `plan ended done with the leg's until unmet: ${r.reason}`;
        return record.result('leg-incomplete', 'failed', leg.name, reason);
    }

    /** Runs one prep of `leg` unless its `until` holds; null once it does, else the stop it ends in. */
    private async playPrep(leg: Leg, prep: PrepLeg, index: number): Promise<RouteResult | null> {
        const { deps, world, record, judge, failures } = this.o;
        const what = `prep "${prep.name}"`;
        const untilPrep = `leg "${leg.name}" ${what} until`;
        const row = rowName({ leg: prep, prepFor: leg.name });
        const before = await judge.judge(leg.name, prep.until, untilPrep);
        if ('stop' in before) return before.stop;
        if (before.met) {
            if (failures.get(row)?.phase === UNTIL_UNMET) await failures.set(row, null);
            return null;
        }
        const over = this.killedAt(leg);
        if (over) return over;
        const lr = this.prepare(prep, leg.name);
        if (typeof lr === 'string') return record.result('cap', 'stopped', leg.name, lr);
        const prev = failures.get(row);
        const ran = await this.run(lr, index);
        const { r, failure, unjudged, restock } = ran;
        if (restock) return restock;
        // out of work short of its until is the same finding as done short of it, unless the until is unjudged
        if (r.status !== 'done' && (!(r.ranOut && !unjudged) || failure?.waitsUsed)) {
            const reason = `${what}: ${failReason(r)}${unjudged}`;
            return this.repeated(ran) ?? record.result('prep-failed', r.status, leg.name, reason, r.code);
        }
        const end = await judge.judge(leg.name, prep.until, untilPrep);
        if ('stop' in end) return end.stop;
        if (end.met) return null;
        if (capped(lr, r)) {
            // a cap is no failure: the record stays as it was (noteEnd cleared it as done)
            if (prev) await failures.set(row, prev);
            return record.result('cap', 'stopped', leg.name, `${what}: ${r.reason}`);
        }
        const rec = await failures.noteUnmet(lr, r, prev, world.view(), !!deps.ironman?.unanswered());
        const why = `${r.reason}; ${rec.unmet!.detail}`;
        if (repeatsOut(rec)) {
            const reason = repeatReason(rec, `${rec.phase}: ${why}`);
            return record.result('repeat-failure', r.status, leg.name, reason, r.code);
        }
        const ended = r.ranOut ? 'ran out of work' : 'ended done';
        return record.result(
            'prep-failed',
            r.status === 'done' ? 'failed' : r.status,
            leg.name,
            `${what} ${ended} with its until unmet: ${why}`,
            r.code,
        );
    }

    // ---- one run of a leg or prep ----

    /** The run of `spec` with the route's stops as they stand now, or a reached stop's reason. */
    private prepare(spec: LegSpec, prepFor?: string): LegRun | string {
        const { deps, world, record, pending } = this.o;
        const { goOn, xpRate } = deps;
        const s = world.view().state;
        record.lastTick = s.tick;
        const routeStops = world.stopsNow(s);
        if (typeof routeStops === 'string') return routeStops;
        const eff = effectivePlan(ownPlan(deps, spec), spec);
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
            bank: world.bankStale ? null : world.bank,
            purse: world.purse,
            ...((prepFor || isMoreToCome) && { handover: spec.until }),
            ...(goOn?.restocks?.left(rowName(of), (spec as Leg).waits) && {
                waitsOut: goOn.restocks.satOut(rowName(of)) ? ('again' as const) : (true as const),
            }),
        };
    }

    /**
     * Runs one leg or prep (of `route.legs[index]`) and writes it down. Nothing is awaited between the run's end and its
     * journal line, a bank open included.
     */
    private async run(lr: LegRun, index: number): Promise<Ran> {
        const { route, deps, world, record, failures, deaths } = this.o;
        const { goOn, ironman } = deps;
        const { going } = this;
        const { tick: before, player: from } = world.state();
        record.runStarts(before);
        const name = rowName(lr);
        const leg = route.legs[index]!;
        const status = { route: route.name, leg: index, legName: name, startTick: before, ...tickRateFields(deps) };
        await record.status({ ...status, status: 'running', updatedAtTick: before });
        const ended = await (lr.prepFor ? deps.runPrep(lr) : deps.runLeg(lr));
        // asked at once, read when the next leg starts: the answer comes while this one is written down
        if (!lr.prepFor) ironman?.ask();
        this.takeBank(name, ended);
        // the run's row and journal line are kept though the state after it cannot be read
        let v: PlanView | null = null;
        let lost: unknown = null;
        try {
            v = world.view();
        } catch (e) {
            lost = e;
        }
        const now = v ? v.state.tick : before;
        record.runEnds(now);

        const { r, unjudged, refill, waitsUsed, refills } = this.judgeRun(lr, ended, v, leg);
        const row = ranRow(name, lr.leg, r, Math.max(0, now - before));
        const goalMet = r.status === 'done' && v ? known(lr.leg.until, v) : undefined;
        // one played for another leg's coins is not to meet it
        if (goalMet !== undefined && (goalMet || world.purse.upTo === undefined)) row.goalMet = goalMet;
        record.add(row, r.watchdog);
        const { logFile } = r;
        if (refills && logFile)
            await record.attempt(`${name}: refill not written down`, () => deps.legRefill?.(logFile));
        await record.journal(row, r);

        going.misplaced = foundNoWay(r, now - before, from, v?.state.player ?? null);
        // `--go-on`: the client's silence is no failure of the leg, and two bad lines are not a repeat
        const { waits, wants } = lr.leg as Leg;
        const forWant =
            (waits !== undefined && !!r.soldOut?.length) || (r.deadEnd !== undefined && wants?.includes(r.deadEnd));
        const isFaultless =
            refill ||
            refills ||
            (goOn && (forWant || going.misplaced || clientGone(r.reason))) ||
            ironman?.unanswered();
        // neither is a kill, of the process or by a player, nor a cap the plan did not end `done`: the record stays as it was
        const isKilled = !!deps.killed?.() || (r.code === 'died' && !!deaths?.byPlayer());
        const isNoFailure = r.status !== 'done' && (isFaultless || isKilled || capped(lr, r));
        if (refills && this.flatShorts === 0) await failures.madeWay(lr);
        const noted = isNoFailure ? null : await failures.noteEnd(lr, r, waitsUsed);
        if (noted) going.relogs = noted.relogs;
        await record.status({ ...status, status: r.status, endTick: now, updatedAtTick: now });
        if (!v) throw lost;

        if (r.status !== 'done' || deps.underAttack?.()) await deps.epilogue?.(r);
        world.bankStale ||= r.epilogue?.actions.some(a => BANK_ACTION.test(a)) ?? false;
        going.died ||= r.code === 'died' || r.epilogue?.ended === 'died';
        going.unfit = r.epilogue !== undefined && r.epilogue.ended !== 'safe' && r.epilogue.ended !== 'died';
        // a prep that got done is no way into the quest
        if (deaths && isQuest(leg))
            deaths.did(lr.prepFor ? [] : r.phases.filter(p => p.statuses.done).map(p => p.phase));
        const restock = refill && record.result('restock', 'failed', leg.name, refill.why, RESTOCK_CODE, RESUME);
        return {
            lr,
            r,
            failure: noted?.record ?? null,
            unjudged,
            refills,
            ...(restock && { restock: { ...restock, stop: { ...restock.stop, waitMs: refill.ms } } }),
        };
    }

    /** The bank as the run leaves it: the record moved on, or taken from what the run saw where there was none. */
    private takeBank(name: string, r: PlanResult): void {
        const { deps, world, record } = this.o;
        if (world.bank && r.bankDelta) {
            const negative = world.moveBank(world.bank, r.bankDelta);
            if (negative.length)
                record.warn(`${name}: bank record went below 0 (${negative.join(', ')}): it was wrong before the run`);
        } else if (!world.bank) world.bank = deps.bankSeen?.() ?? null;
    }

    /** The run's result as the leg takes it, on `v` after it (null: not readable): some ends of a plan are none of the leg. */
    private judgeRun(lr: LegRun, ended: PlanResult, v: PlanView | null, leg: Leg) {
        const { deps, world, judge } = this.o;
        const { goOn } = deps;
        // A plan with an `until` of its own that ran out of work has still done the leg's when that one holds.
        const met = v && ended.ranOut ? known(lr.leg.until, v) : false;
        const unjudged =
            met === undefined && world.bank === null && ended.status !== 'done'
                ? `; ${judge.unread()}: could not judge the until`
                : '';
        const { enough } = lr.leg as Leg;
        const tickMs = tickRateFields(deps).tickMs ?? BASE_TICK_MS;
        const due =
            v && goOn?.restocks
                ? restockWait(goOn.restocks, { lr, r: ended, v, leg, tickMs, killed: !!deps.killed?.() })
                : null;
        const waitsUsed = due === 'used up';
        const refill = due === 'used up' ? null : due;
        let r = ended;
        if (refill) r = { ...legDone(r, refill.why), status: 'failed' };
        else if (met) r = legDone(r, "the leg's until holds");
        else if (passes(lr.leg, r)) r = legDone(r, 'the leg goes on after it');
        // a shop that sold short can leave its plan with nothing left to try
        else if (v && r.ranOut && enough && known(enough, v)) r = legDone(r, "the leg's enough holds");

        const isShort = v !== null && isShortOf(lr.leg, r, v);
        // a prep's own XP (the fishing) is none of the leg's
        if (!lr.prepFor && madeXp(lr, r)) this.flatShorts = 0;
        else if (isShort) this.flatShorts++;
        return { r, unjudged, refill, waitsUsed, refills: isShort && this.flatShorts <= FLAT_REFILLS };
    }

    /** The stop for a failed run whose record (FailureBook.noteEnd) has repeated out, else null. */
    private repeated({ lr, r, failure, unjudged }: Ran): RouteResult | null {
        if (!failure || !repeatsOut(failure)) return null;
        const reason = `${repeatReason(failure, `${failedPhase(r)}: ${r.reason}`)}${unjudged}`;
        return this.o.record.result('repeat-failure', r.status, lr.prepFor ?? lr.leg.name, reason, r.code);
    }

    /** The goal of a leg holds after a run of it that ended in a death: the run is on record as failed, so this is written down beside it. */
    private async metAfterDeath({ lr, r: died }: Ran, index: number): Promise<null> {
        const { route, deps, record, failures } = this.o;
        const legName = lr.leg.name;
        const r: PlanResult = { ...legDone(died, "the leg's until holds after it"), xpGained: {}, durationMs: 0 };
        const row = { ...ranRow(legName, lr.leg, r, 0), timeShare: null, goalMet: true };
        record.add(row);
        const written = await record.journal(row, r);
        const { logFile } = r;
        if (written && logFile)
            await record.attempt(`${legName}: journal line not written`, () => deps.legMet?.(logFile));
        await failures.set(legName, null);
        const at = { startTick: record.runStart, endTick: record.lastTick, updatedAtTick: record.lastTick };
        await record.status({
            route: route.name,
            leg: index,
            legName,
            status: 'done',
            ...at,
            ...tickRateFields(deps),
        });
        this.going.ran = true;
        return null;
    }

    private killedAt(leg: Leg): RouteResult | null {
        return this.o.deps.killed?.() ? this.o.record.result('killed', 'stopped', leg.name, 'killed') : null;
    }
}
