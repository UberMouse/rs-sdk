// The plan's rails: what ends a plan whose phases keep running but get nowhere. Each rail watches one way of going
// nowhere, and says so as a PlanEnd; runPlan asks them after every phase run, in the order they are declared here.
import type { BotWorldState } from '../../../sdk/types';
import { XP_RATE } from '../../../wiki/world/model/server';
import { PREFLIGHT_REASON } from '../engine/end';
import { isAttacked } from '../interrupts';
import { NOTHING_REACHED } from '../../tasks/combat/params';
import { LOST_GIVE_UP_TICKS, OTHERS_THERE } from '../lost';
import type { OnFailDecision, Phase, PlanDef } from '../plan';
import { isTaken } from '../refused';
import type { TaskResult, TaskStatus } from '../task';
import { totalXp } from '../util';
import type { PlanEnd, RunPlanOptions } from './run';
import { idleSignature, stableSignature } from './settle';

export const DEFAULT_MAX_FAILS = 3;
const DEFAULT_MAX_IDLE_PHASES = 3;
/**
 * The same phase ending `done` this many times in a row, each leaving the world as it found it apart from coins, fails
 * the plan `stuck`: a phase that "succeeds" without effect (a buy into a full pack) changes Coins every pass, which the
 * idle rail reads as progress.
 */
export const DEFAULT_MAX_NO_PROGRESS_DONES = 8;
/**
 * Consecutive runs of `waits` phases, of any phase, each ended by its `until`, that fail the plan. Such a wait is outside the idle
 * rail, so this is its only bound: without it an `until` that flips back before every selection (an NPC pacing in and
 * out of range) would repeat forever in a plan with no `--until`. Deliberately generous: a real wait ends within a few.
 */
const DEFAULT_MAX_WAITS = 50;

/**
 * How long a phase is tried again uncounted for want of what other players had (waitsForOthers), whichever is later,
 * since its last real gain: in a crowd nearly every failure looks like one, a fault of the bot's own too.
 */
export const CROWDED_RETRIES = 10;
export const CROWDED_TICKS = 1500;
/**
 * The XP in one skill that is a real gain, for each level of it: the skill's level times 4 XP at the server's rate, a few
 * kills or catches at any level (100 XP at level 1, 9,900 at 99). It may take several runs to come to it.
 */
export const REAL_GAIN_XP_PER_LEVEL = 4 * XP_RATE;

/**
 * How long the plan goes on without progress (XP, the plan's `progress`) on `lone` phases: with another player in view
 * within the last LONE_RESPAWN_TICKS, a queue of them each at his fight; with none, until what he took is back.
 */
export const LONE_WAIT_TICKS = 1500;
export const LONE_RESPAWN_TICKS = 200;
/**
 * The most ticks of `lone` runs that came to nothing since the plan's `progress` last changed, by whichever phase: XP does
 * not count, as hits on a boss that others finish give it for ever. A plan with no `progress` has them for all its waits
 * that no `done` run ends.
 */
export const LONE_TOTAL_TICKS = 2 * LONE_WAIT_TICKS;
/** A `lone` run that starts this long after the last one's end is a wait of its own: the plan did other things between. */
const LONE_GAP_TICKS = 100;

const realGain = (xp: Record<string, number>, skills: BotWorldState['skills']): boolean =>
    Object.entries(xp).some(
        ([skill, n]) => n >= REAL_GAIN_XP_PER_LEVEL * (skills.find(k => k.name === skill)?.baseLevel ?? 1),
    );

/** A run that says another player had what it was after. */
const othersHad = ({ status, code, reason }: TaskResult): boolean =>
    status === 'failed' && (reason.endsWith(OTHERS_THERE) || (code === 'refused' && isTaken(reason)));

/** A phase's failures in a row for want of what other players had. */
interface Crowded {
    /** The tick of the first with no XP since. */
    quietSince: number;
    /** Since the last real gain: the first one's tick, how often the phase was tried again, and the XP by skill. */
    since: number;
    retries: number;
    xp: Record<string, number>;
}

/** An idle run's record, for the idle rail. */
interface IdleRun {
    name: string;
    status: TaskStatus;
    reason: string;
}

/** A phase run that has ended, as the rails judge it. */
export interface EndedRun {
    phase: Phase;
    result: TaskResult;
    /** What the phase's `onFail` decided; undefined for a run that did not fail. */
    decision: OnFailDecision | undefined;
    /** The phase's own `until` ended it. */
    phaseUntil: boolean;
    /** The state the phase was chosen in. */
    before: BotWorldState;
    /** The state as the run returned, before the settle; null when it could not be read. */
    left: BotWorldState | null;
    /** The settled state after it; null when it could not be read. */
    after: BotWorldState | null;
    /** The plan's `progress` at the choice and on the settled state; absent for a plan without one. */
    progress?: { before: string; after: string };
    /** Whether the plan's `until` holds on the settled state; false for a plan without one. Asked only as the idle rail ends it. */
    untilHolds: () => boolean;
    /** The plan's dead end that holds on the settled state. Asked only as the idle rail ends it. */
    deadEnd: () => string | undefined;
}

/** A run as `waitsForLone` judges it: the states and the plan's `progress` at its choice and at its end. */
export interface LoneRun extends Pick<EndedRun, 'phase' | 'result' | 'decision' | 'phaseUntil' | 'before'> {
    now: BotWorldState;
    progress: { before: string; after: string };
}

/** The code of a plan ended by one phase run's failure: only a preflight refusal has one. */
const codeOf = ({ reason }: TaskResult) => (reason.startsWith(PREFLIGHT_REASON) ? { code: 'preflight' as const } : {});

export class Rails {
    /** The phase that just failed with 'continue', skipped by the next selection. */
    skip: string | null = null;
    /** Consecutive failures per phase, cleared when it ends `done`. */
    private readonly fails = new Map<string, number>();
    /** By phase, cleared by any other end. */
    private readonly crowded = new Map<string, Crowded>();
    /** The wait of the `lone` phases: what the plan had got to, since when, and when a player was last seen about. */
    private lone: { mark: string; since: number; until: number; playersAt: number | null } | null = null;
    /** Of the `lone` runs at one `progress`: their ticks and those between, and the last one's end. */
    private loneTotal: { ticks: number; until: number; progress: string } | null = null;
    /** The `lone` phase `skip` names: it is chosen all the same when no other phase applies. */
    private loneSkip: string | null = null;
    /** The reason of each phase's last preflight refusal, cleared by its next run of any other end. */
    private readonly refused = new Map<string, string>();
    /** The phase of each consecutive `TaskDef.observes` run, of any phase; cleared by any acting run. */
    private lookRun: string[] = [];
    /** The phase of each consecutive `until`-ended wait run, of any phase; cleared by any other run. */
    private waitRun: string[] = [];
    /**
     * The phase selected back to back, ending done with no progress, and how many times so far. A failed or retried run
     * resets it; an until-ended wait and a look leave it as it is (like the idle rail).
     */
    private noProgress: { name: string; n: number } | null = null;
    /** The phases of the current run of idle phases, in order. */
    private idle: IdleRun[] = [];
    /** The previous phase run's name when it ended done, else null. */
    private prevDone: string | null = null;
    /**
     * End states (idleSignature) of the phase runs since XP last rose. A run that ends in one of them,
     * or where it started, is idle: that catches phases that undo each other (deposit then withdraw,
     * walk there then back), each changing the state but the plan going nowhere.
     */
    private readonly endsSinceXp = new Set<string>();
    private xpMark: number;
    /** `waitsForFlag` has answered yes since XP last rose. */
    private flagWaited = false;
    private readonly maxIdle: number;
    private readonly maxNoProgressDones: number;
    private readonly maxWaits: number;

    constructor(
        private readonly def: PlanDef,
        opts: Pick<RunPlanOptions, 'maxIdlePhases' | 'maxNoProgressDones' | 'maxWaits'>,
        first: BotWorldState,
    ) {
        this.maxIdle = opts.maxIdlePhases ?? def.maxIdlePhases ?? DEFAULT_MAX_IDLE_PHASES;
        this.maxNoProgressDones = opts.maxNoProgressDones ?? DEFAULT_MAX_NO_PROGRESS_DONES;
        this.maxWaits = opts.maxWaits ?? DEFAULT_MAX_WAITS;
        this.xpMark = totalXp(first);
    }

    /** The bot was moved between two phase runs (escape.ts): the next is not back to back with the last. */
    interrupted(): void {
        this.prevDone = null;
    }

    /**
     * Whether an end for want of anything to do (`plan-idle`, `no-phase`) is put off until the client's combat flag drops:
     * it is up with nothing attacking, and some conditions and task steps read it. Once per XP gain; the counts start again.
     */
    waitsForFlag(end: PlanEnd, s: BotWorldState | null): boolean {
        if (end.code !== 'plan-idle' && end.code !== 'no-phase') return false;
        if (this.flagWaited || !s?.player?.combat.inCombat || isAttacked(s)) return false;
        this.flagWaited = true;
        this.idle = [];
        this.lookRun = [];
        this.waitRun = [];
        this.noProgress = null;
        this.prevDone = null;
        return true;
    }

    /**
     * The same preflight refusal twice in a row fails the plan, whatever `onFail` and `maxFails` say: it changes nothing
     * a retry or another phase could have fixed.
     */
    refusedAgain({ name }: Phase, result: TaskResult): PlanEnd | null {
        if (result.status !== 'failed' || !result.reason.startsWith(PREFLIGHT_REASON)) {
            this.refused.delete(name);
            return null;
        }
        if (this.refused.get(name) === result.reason)
            return {
                status: 'failed',
                reason: `${name} refused at preflight twice in a row: ${result.reason.slice(PREFLIGHT_REASON.length)}`,
                code: 'preflight',
            };
        this.refused.set(name, result.reason);
        return null;
    }

    /**
     * A failure that would count towards the plan's end, for want of something other players had (OTHERS_THERE): the
     * phase is tried again instead, uncounted, until LOST_GIVE_UP_TICKS have gone by since the first with no XP between,
     * or CROWDED_RETRIES and CROWDED_TICKS both since the last real gain. Then they count, until there is another.
     * A phase that `continue`s has somewhere else to go.
     */
    waitsForOthers(
        { name }: Phase,
        result: TaskResult,
        decision: OnFailDecision | undefined,
        { tick, skills }: Pick<BotWorldState, 'tick' | 'skills'>,
    ): boolean {
        if (result.status !== 'failed' || decision === 'continue' || !result.reason.endsWith(OTHERS_THERE)) {
            this.crowded.delete(name);
            return false;
        }
        const fresh = (): Crowded => ({ quietSince: tick, since: tick, retries: 0, xp: {} });
        let c = this.crowded.get(name) ?? fresh();
        for (const [skill, xp] of Object.entries(result.xpGained)) {
            if (xp <= 0) continue;
            c.quietSince = tick;
            c.xp[skill] = (c.xp[skill] ?? 0) + xp;
        }
        if (realGain(c.xp, skills)) c = fresh();
        this.crowded.set(name, c);
        if (tick - c.quietSince >= LOST_GIVE_UP_TICKS) return false;
        if (c.retries >= CROWDED_RETRIES && tick - c.since >= CROWDED_TICKS) return false;
        c.retries++;
        return true;
    }

    /**
     * Whether a `lone` phase's run got nowhere for want of its target (Phase.lone): the plan then chooses again, outside
     * every rail below, until the wait is over, which ends it.
     */
    waitsForLone(run: LoneRun): boolean | PlanEnd {
        const { phase, result, decision, phaseUntil, before, now, progress } = run;
        if (!phase.lone) return false;
        const theirs = othersHad(result) || result.code === NOTHING_REACHED;
        // A failure with a code of its own (no food, too strong) is not for want of the target.
        const wanting =
            result.status === 'done'
                ? phaseUntil
                : result.status === 'failed' && (theirs || result.code === undefined || result.code === 'unreachable');
        if (!wanting || progress.after !== progress.before) {
            this.lone = null;
            if (result.status === 'done') this.loneTotal = null;
            return wanting && theirs;
        }
        const total = this.addLone(run);
        if (total >= LONE_TOTAL_TICKS)
            return {
                status: 'failed',
                reason: `${phase.name}: it came to nothing for ${total} ticks (last: ${result.reason})`,
                code: 'repeat-fail',
            };
        if (totalXp(now) !== totalXp(before)) {
            this.lone = null;
            // It got somewhere (hits on a boss) and then the target was somebody else's: no failure either.
            return theirs;
        }
        const mark = `${totalXp(now)}|${progress.after}`;
        // Another phase got on since the last wait, or was at something else for a while: a new one.
        if (this.lone?.mark !== mark || before.tick - this.lone.until > LONE_GAP_TICKS)
            this.lone = { mark, since: before.tick, until: now.tick, playersAt: null };
        const wait = this.lone;
        wait.until = now.tick;
        if (now.nearbyPlayers.length > 0 || othersHad(result)) wait.playersAt = now.tick;
        const crowded = wait.playersAt !== null && now.tick - wait.playersAt <= LONE_RESPAWN_TICKS;
        const waited = now.tick - wait.since;
        if (waited < (crowded ? LONE_WAIT_TICKS : LONE_RESPAWN_TICKS)) {
            // Nor do the other phases between two waits (a step out of a demon's way) add up to an idle plan.
            this.idle = [];
            this.noProgress = null;
            this.prevDone = null;
            // It may have failed for a reason of its own ("You need a key"), which another phase puts right.
            if (decision === 'continue' && !theirs) this.skip = this.loneSkip = phase.name;
            return true;
        }
        return {
            status: 'failed',
            reason: `${phase.name}: ${crowded ? 'other players had it' : 'it was gone'} for ${waited} ticks (last: ${result.reason})`,
            code: 'repeat-fail',
        };
    }

    /** Whether the phase `skip` names may be chosen after all, as no other applies. */
    get skipYields(): boolean {
        return this.skip !== null && this.skip === this.loneSkip;
    }

    /** Leaves `name` out of the next selection, unless no other phase applies. */
    skipIfOther(name: string): void {
        this.skip = this.loneSkip = name;
    }

    /** Adds a run to `loneTotal`, afresh when the plan has got on since the last. A long time at other phases counts little. */
    private addLone({ before, now, progress }: LoneRun): number {
        if (this.loneTotal?.progress !== progress.before)
            this.loneTotal = { ticks: 0, until: before.tick, progress: progress.before };
        const t = this.loneTotal;
        t.ticks += now.tick - before.tick + Math.min(before.tick - t.until, LONE_GAP_TICKS);
        t.until = now.tick;
        return t.ticks;
    }

    /** A failure ends the plan when `onFail` says so, or once the phase has failed `maxFails` times in a row. */
    failed(phase: Phase, result: TaskResult, decision: OnFailDecision | undefined): PlanEnd | null {
        const { name } = phase;
        if (result.status === 'done') {
            this.fails.delete(name);
            return null;
        }
        const n = (this.fails.get(name) ?? 0) + 1;
        this.fails.set(name, n);
        if (decision === 'fail' || decision === undefined)
            return { status: result.status, reason: `${name}: ${result.reason}`, ...codeOf(result) };
        if (n >= (phase.maxFails ?? this.def.defaults?.maxFails ?? DEFAULT_MAX_FAILS))
            return {
                status: 'failed',
                reason: `${name} failed ${n} times in a row: ${result.reason}`,
                code: 'repeat-fail',
            };
        // A look leaves the skip as the acting run before it set it (TaskDef.observes).
        if (decision === 'continue' && !phase.task.observes) {
            this.skip = name;
            this.loneSkip = null;
        }
        return null;
    }

    /**
     * After a look (TaskDef.observes). A look is outside every rail below: the acting runs around it are judged as if it
     * had not run. A journal it saw change is progress, though, which the idle signature cannot see. Looks are bounded on
     * their own, by the idle rail's length: one whose `when` still holds after it ended done would otherwise be chosen
     * again forever. A changed journal does not exempt a look from this count.
     */
    looked(name: string, journalMoved: boolean): PlanEnd | null {
        if (journalMoved) this.idle = [];
        this.lookRun = [...this.lookRun, name];
        const n = this.lookRun.length;
        if (n < this.maxIdle) return null;
        const names = [...new Set(this.lookRun)];
        return {
            status: 'failed',
            code: 'plan-idle',
            reason:
                names.length === 1
                    ? `${names[0]} looked ${n} times in a row with no acting run between`
                    : `looked ${n} times in a row across ${names.join(', ')} with no acting run between`,
        };
    }

    /** After an acting run: the waits, then the no-progress count, then the idle rail. */
    acted(run: EndedRun): PlanEnd | null {
        const { phase, result, decision, after } = run;
        this.lookRun = [];
        if (after && totalXp(after) > this.xpMark) {
            this.xpMark = totalXp(after);
            this.endsSinceXp.clear();
            this.flagWaited = false;
        }
        // A wait its phase's `until` ended (TaskDef.waits) is left out of the idle rail: what it waited on (an NPC moving)
        // can be outside the idle signature. The idle run built up so far is kept as it is: neither extended nor reset.
        // Nor is a walk after something that moves (Phase.follows), whichever way it went.
        const waited =
            result.status === 'done' && (phase.follows === true || (phase.task.waits === true && run.phaseUntil));
        const tooManyWaits = this.waited(phase.name, waited);
        if (tooManyWaits) return tooManyWaits;
        // A retried failure is bounded by maxFails, not the idle rail: retrying in an unchanged state is its point.
        if (decision === 'retry') this.noProgress = null;
        if (decision === 'retry' || waited) {
            this.prevDone = null;
            return null;
        }
        return this.repeatsDone(run) ?? this.idled(run);
    }

    /** Bounds the waits by maxWaits: consecutive ones of any phase (alternating wait phases would otherwise never reach it). */
    private waited(name: string, waited: boolean): PlanEnd | null {
        this.waitRun = waited ? [...this.waitRun, name] : [];
        const n = this.waitRun.length;
        if (n < this.maxWaits) return null;
        const names = [...new Set(this.waitRun)];
        return {
            status: 'failed',
            code: 'plan-idle',
            reason:
                names.length === 1
                    ? `${names[0]} waited ${n} times in a row with its until met each time`
                    : `waited ${n} times in a row across ${names.join(', ')} with their untils met each time`,
        };
    }

    /** The same phase ending done again and again with nothing but coins changed (see DEFAULT_MAX_NO_PROGRESS_DONES). */
    private repeatsDone({ phase: { name }, result, before, after }: EndedRun): PlanEnd | null {
        if (result.status !== 'done' || !after || stableSignature(after) !== stableSignature(before)) {
            this.noProgress = null;
            return null;
        }
        const n = this.noProgress?.name === name ? this.noProgress.n + 1 : 1;
        this.noProgress = { name, n };
        if (n < this.maxNoProgressDones) return null;
        return {
            status: 'stuck',
            code: 'plan-idle',
            reason: `${name} ended done ${n} times in a row with no progress (last: ${result.reason})`,
        };
    }

    /**
     * The idle rail: the plan ends once `maxIdle` phase runs in a row were idle, or when a phase just ended done at once
     * in the state it started in, right after it ended done (chosen again and finished at once, it has nothing left to
     * do; not a run that closed a dialog). It ends `failed` (`plan-idle`) either way, but for a plan without an `until` whose idle runs all ended done:
     * that one is `done`, its phases ran out of work. A plan whose `until` holds by now is left to the next selection,
     * which ends it `plan until met`. One of the plan's `deadEnds` that holds names the end, whatever the idle runs ended.
     */
    private idled(run: EndedRun): PlanEnd | null {
        const { result, before, left, after, progress, untilHolds, deadEnd } = run;
        const { name } = run.phase;
        // The plan's own measure is part of the state: a stocking loop gains no XP and ends in the same places with
        // the same pack, but its bank count climbs.
        const start = `${idleSignature(before)}|${progress?.before ?? ''}`;
        const end = after && `${idleSignature(after)}|${progress?.after ?? ''}`;
        const isIdle = end !== null && (end === start || this.endsSinceXp.has(end));
        if (end !== null) this.endsSinceXp.add(end);
        this.idle = isIdle ? [...this.idle, { name, status: result.status, reason: result.reason }] : [];
        // A run that closed the dialog it found did something, though nothing the signature reads moved: the
        // level-up box behind a scene's last page is a second run of the phase that pages them. Read as the run
        // returned: the next box may be open by the settled state.
        const closed = before.dialog.isOpen && left?.dialog.isOpen === false;
        const instantRepeat = result.status === 'done' && end === start && this.prevDone === name && !closed;
        this.prevDone = result.status === 'done' ? name : null;

        const last = this.idle.at(-1);
        if (last === undefined) return null;
        const allDone = this.idle.every(r => r.status === 'done');
        if (this.idle.length < this.maxIdle && !(instantRepeat && allDone)) return null;
        const dead = untilHolds() ? undefined : deadEnd();
        if (dead !== undefined)
            return {
                status: 'failed',
                reason: `dead end "${dead}": ${name} ended ${result.status} (${last.reason})`,
                code: 'plan-idle',
                ranOut: true,
                deadEnd: dead,
            };
        if (allDone) {
            const names = [...new Set(this.idle.map(r => r.name))].join(', ');
            const reason = `nothing left to do: ${names} done (${last.reason})`;
            if (!this.def.until) return { status: 'done', reason };
            if (untilHolds()) return null;
            return { status: 'failed', reason: `${reason}; plan until not met`, code: 'plan-idle', ranOut: true };
        }
        return {
            status: 'failed',
            code: 'plan-idle',
            reason: `phases make no progress (no XP, and each ended where it started or in a state seen since): ${this.idle.map(r => r.name).join(', ')}`,
        };
    }
}
