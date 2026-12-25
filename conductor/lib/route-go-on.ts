// The legs of a `--go-on` route: one that fails is put off, and the route plays on with those after it that need nothing it
// gives. Which leg comes next is route-choice.ts's to say; this plays it and says how the route ends. Pure, as route-run.ts is.
import { type DeathBook, ROUTE_DEATHS } from './deaths';
import { NO_GAIN_CODE } from './gain-watch';
import { repeatBlockReason } from './leg-failures';
import type { LegSpec } from './route';
import { type LegChoice, type PutOffLeg } from './route-choice';
import { gains } from './route-needs';
import {
    BANK_RESUME,
    CLIENT_GONE_CODE,
    clientGone,
    DEATHS_CODE,
    ENDS_FOR_GOOD,
    FAILED_IN_A_ROW_CODE,
    noWay,
    PUT_OFF_RESUME,
    RESUME,
    type RouteResult,
    type RouteStopKind,
    type RouteStatus,
    STATUS_IN_DOUBT_CODE,
} from './route-result';
import type { Leg } from './route';
import type { PlanView } from './plan';
import type { RestockBook } from './restock';

/** A `--go-on` route ends at this many failed legs with none done between: the bot is likelier at fault than they are. */
const FAILED_IN_A_ROW = 3;

/** How playing one leg went (route-run.ts playLeg). */
export interface LegEnd {
    /** Null once it is done, or left out; else the stop it ends in. */
    stop: RouteResult | null;
    /** The leg itself was played, not only a prep of it. */
    ran: boolean;
    /** The bot died in it, or in its epilogue. */
    died: boolean;
    /** It left a bot no other leg may start on: logged out, or still poisoned or under attack. */
    unfit: boolean;
    /** It found no way from where the bot stands: no fault of the leg's. */
    misplaced: boolean;
    /** It ended for want of a gain and has had no new login for it (LegFailure.relogged). */
    relogs: boolean;
    /** It earned what it was to for another leg (LegChoice.upTo), its own goal unmet: it stays to be done. */
    earned: boolean;
}

/** What `--go-on` is given by the caller (RouteDeps.goOn). */
export interface GoOn {
    /** A plan's file text, for what it names beside its predicates. */
    source?(spec: LegSpec): string | undefined;
    /** Said each time a leg is put off. */
    onPutOff?(leg: PutOffLeg): void;
    /** Asked before each leg, with what the put-off ones run: why a new process has to take over now, else null. */
    reload?(putOff: LegSpec[]): string | null;
    /** The route's deaths, those of the processes before included; none: only its own count. */
    deaths?: DeathBook;
    /** The waits for sold-out shelves, over the processes; none: no leg waits for one. */
    restocks?: RestockBook;
    /** Plays on the spot, doing nothing, for about so many ticks: only time played takes a player's mark off. */
    rest?(ticks: number): Promise<boolean>;
}

/** What the route's run lends `playOn`. */
interface GoOnRun {
    goOn: GoOn;
    choice: LegChoice;
    deaths: DeathBook;
    view(): PlanView;
    playLeg(leg: Leg): Promise<LegEnd>;
    /** The route's own end is reached: a kill. */
    killed(): boolean;
    /** The route's `--until` is reached. */
    stopsReached(): boolean;
    warn(line: string): void;
    /** Whether the failures noted outlive the process (FailureBook.isKept). */
    failuresKept(): boolean;
    /** Opens the bank if it has not been read yet: who waits for a leg put off hangs on it. A result ends the route. */
    readBank(leg: string): Promise<RouteResult | null>;
    allDone(): Promise<RouteResult>;
    /** Counts the route's ticks up to now: it ends between legs. */
    noneLeft(): void;
    result(
        kind: RouteStopKind,
        status: RouteStatus,
        leg: string | null,
        reason: string,
        code?: string,
        resume?: string,
    ): RouteResult;
}

export async function playOn(run: GoOnRun): Promise<RouteResult> {
    const { goOn, choice, view } = run;
    const { restocks } = goOn;
    /** The legs that failed with none done since. */
    let inARow = 0;
    /** The deaths of this process. */
    let deaths = 0;
    /** The deaths and player kills the choice of legs knows of. */
    const onFile = () => run.deaths.count + run.deaths.kills;
    let known = onFile();
    /** The next leg, chosen anew after a death that no leg ended in: it came between two runs. */
    const next = () => {
        const unknown = onFile() - known;
        if (unknown > 0) {
            known += unknown;
            deaths += unknown;
            choice.died();
        }
        return choice.next();
    };
    const tooMany = () => run.deaths.count >= ROUTE_DEATHS;
    const putOff = (...of: Parameters<LegChoice['putOff']>) => {
        const said = choice.putOff(...of);
        goOn.onPutOff?.(said);
        return run.readBank(of[0].name);
    };
    /** `next`, or with nothing but legs that wait out a player's mark, that wait first. */
    const nextOrRest = async (): Promise<Leg | undefined> => {
        for (let leg = next(); ; leg = next()) {
            if (leg || !goOn.rest || run.killed() || run.stopsReached()) return leg;
            const waitsFor = choice.undone().legs.find(l => choice.onlyResting(l));
            if (!waitsFor) return;
            const left = run.deaths.resting(waitsFor.name);
            run.warn(`nothing to play but ${waitsFor.name}, ${left} played ticks after a player's kill in it: waiting`);
            const rested = await goOn.rest(left);
            const still = run.deaths.resting(waitsFor.name);
            // cut short (an attack), or a wait that takes nothing off: no other one is begun. A mark run down all the
            // same leaves a leg to play, not a route that is done
            if (still > 0 && (!rested || still >= left)) return;
        }
    };
    for (let leg = await nextOrRest(); leg && inARow < FAILED_IN_A_ROW && !tooMany(); leg = await nextOrRest()) {
        const playing = leg;
        const why = goOn.reload?.(choice.putOffs().flatMap(({ leg: l }) => [l, ...(l.prep ?? [])]));
        if (why) return run.result('reload', 'stopped', leg.name, why);
        const block = choice.refusal(leg);
        if (block) {
            const noBank = await putOff(leg, { kind: 'repeat-failure', reason: repeatBlockReason(block) }, false);
            if (noBank) return noBank;
            continue;
        }
        if (leg.skip === undefined && choice.isMet(leg) !== true)
            restocks?.playing(leg.name, choice.asItIs(leg), view().state.tick, choice.upTo);
        run.deaths.playing(leg.name, () => gains(playing, view()));
        const end = await run.playLeg(leg);
        const { stop, died } = end;
        if (stop?.stop.kind !== 'restock' && stop?.stop.kind !== 'killed') restocks?.played(leg.name);
        // before anything returns: a leg done after a death, or stopped by a kill, has cost the gear all the same
        let killed = false;
        if (died) {
            choice.died();
            killed = run.deaths.died(leg.name);
            if (!killed) deaths++;
            known = onFile();
        }
        if (end.earned) {
            choice.earned();
            restocks?.ended(leg.name);
            inARow = 0;
            continue;
        }
        if (!stop) {
            choice.finished(leg, end.ran);
            if (end.ran) inARow = 0;
            continue;
        }
        // the same leg is played next, once the shelf is full: no other before it
        if (stop.stop.kind === 'restock') {
            restocks?.ended(leg.name);
            return stop;
        }
        // the route's own end (a kill, its `--until`, the account's status) is no leg's failure
        if (stop.stop.kind === 'killed' || ENDS_FOR_GOOD.includes(stop.stop.kind) || run.killed()) return stop;
        if (run.stopsReached()) return stop;
        // a player's kill is no fault of the leg's: not put off as failed, only held back (route-choice.ts)
        if (killed && !end.unfit) continue;
        // the supervisor logs the bot in anew and the same leg is played again; not where that cannot be written down
        if (end.relogs && !died && run.failuresKept())
            return { ...stop, stop: { ...stop.stop, kind: 'relog', code: NO_GAIN_CODE, resume: RESUME } };
        // no client to play the next leg with (whether or not it is back by now), or a bot logged out, poisoned or
        // under attack: the route ends, and its end looks after the bot
        const gone = clientGone(stop.stop.reason);
        // it ended by itself; cut off by the line it is gone on with
        if (!gone || died) restocks?.ended(leg.name);
        if (gone || end.unfit) return { ...notItsOwnEnd(stop, gone), ...(deaths && { deaths }) };
        // the bank could not be read from here, so nothing was run
        const misplaced = end.misplaced || (stop.stop.resume === BANK_RESUME && noWay(stop.stop.reason));
        // unmet requires ran nothing, and say nothing of the bot; nor does a server that did not answer
        if (stop.stop.kind !== 'requires-unmet' && stop.stop.code !== STATUS_IN_DOUBT_CODE && !misplaced) inARow++;
        // not from here: no try of it, and tried again as any once a leg has been done
        const noBank = await putOff(leg, died ? { ...stop.stop, code: 'died' } : stop.stop, !misplaced);
        if (noBank) return noBank;
    }
    const ended = notDone(run, inARow, tooMany());
    if (!ended) return run.allDone();
    if (!choice.done) restocks?.idle();
    return { ...ended, ...(deaths && { deaths }) };
}

/** A leg's stop as the end of the route: never `cap`, which says the route reached its own `--until`. */
function notItsOwnEnd(r: RouteResult, gone: boolean): RouteResult {
    const cap = r.stop.kind === 'cap';
    return {
        ...r,
        ...(cap && { status: 'failed' as const }),
        stop: { ...r.stop, ...(cap && { kind: 'failed' as const }), ...(gone && { code: CLIENT_GONE_CODE }) },
    };
}

/** The end of a route with nothing left to play now: what is not done, and why. Null where all is. */
function notDone(run: GoOnRun, inARow: number, tooManyDeaths: boolean): RouteResult | null {
    const { choice } = run;
    const failed = choice.putOffs().map(p => p.said);
    const { legs: undone, barred } = choice.undone();
    const over = tooManyDeaths && undone.length > 0;
    if (!failed.length && !barred.length && !over) return null;
    run.noneLeft();
    const said = failed.map(p => `${p.leg} (${p.kind}: ${p.reason})`).join('; ');
    const ended = (say: string, code: string | undefined) => {
        const leg = failed[0]?.leg ?? barred[0]?.leg ?? undone[0]!.name;
        const r = run.result('put-off', 'failed', leg, '', code, PUT_OFF_RESUME);
        const held = r.waiting?.map(w => `${w.leg} (${w.why} of ${w.for})`) ?? [];
        const reason = [
            `${say}not done: ${said || 'nothing put off'}`,
            ...(held.length ? [`waiting: ${held.join(', ')}`] : []),
            ...(barred.length ? [`held back by deaths: ${barred.map(w => `${w.leg} (${w.why})`).join(', ')}`] : []),
        ].join('; ');
        return { ...r, stop: { ...r.stop, reason } };
    };
    const inDoubt = failed.some(p => p.code === STATUS_IN_DOUBT_CODE);
    // a leg that only a player's mark holds comes by itself: no look is waited for while one is left
    const comes = undone.some(l => choice.onlyResting(l));
    if (over || (!inDoubt && !comes && choice.allBarred(undone))) {
        const { count } = run.deaths;
        return ended(`${count ? `${count} deaths since somebody looked, ` : ''}look at the bot's gear; `, DEATHS_CODE);
    }
    // told apart from nothing left to play: the bot is likelier at fault than the legs
    if (inARow >= FAILED_IN_A_ROW && choice.next())
        return ended(
            `${inARow} legs failed with none done between and others could still be played, look at the bot; `,
            FAILED_IN_A_ROW_CODE,
        );
    return ended('', inDoubt ? STATUS_IN_DOUBT_CODE : failed[0]?.code);
}
