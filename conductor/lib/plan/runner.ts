// Runs a plan (lib/plan.ts). The runner does with phases what the engine does with steps: the first phase whose `when`
// holds runs (select.ts); it ends early through an external stop (the plan's stops, the plan's `until`, the phase's
// `until`); its outcome either loops back to selection or ends the plan. What ends a plan that keeps running phases and
// gets nowhere is in rails.ts, and the result it all adds up to in result.ts.
//
// Every phase run gets its own driver, log and recording from `newPhaseRun`, so each replays like a task run.
import type { BotWorldState } from '../../../sdk/types';
import { embattled } from '../calm';
import { shotAt } from '../epilogue/styles';
import { diedSince, findFood, guardLabel, isAttacked, lowForAttackers } from '../interrupts';
import {
    invalidParams,
    type OnFailDecision,
    type ParsedPhase,
    paramsOf,
    parsePhases,
    type Phase,
    type PlanDef,
    type PlanResult,
    type PlanView,
} from '../plan';
import type { ExternalEnd } from '../engine/end';
import { NO_GAIN_CODE, NO_GAIN_ENDS } from '../gain-watch';
import { checkStops, describeStop, validateStops } from '../stop';
import type { TaskResult } from '../task';
import { tickRateFields } from '../tick-rate';
import { errMessage, errStack } from '../util';
import shop from '../../tasks/shop';
import { fetchKit, keepKit, needLabel, shortBankNeeds, shortNeeds } from './kit';
import { atCounter } from './counter';
import { healUp } from './feed';
import { wakeUp } from './wake';
import { declineOldTrade } from './old-trade';
import { emitPhaseEnd, runPhase } from './phase-run';
import { dropOwedPrayers, noteFoundPrayers, dropOwnPrayers, noteOwnPrayers, prayersKept } from './own-prayers';
import { Rails } from './rails';
import { endedPackFull, freeSlot, lootWanted, needsSlot, spareSlot } from './room';
import { addRun, finish as finishPlan, killedResult } from './result';
import { lacksToWaitFor } from '../restock';
import { ask, observe, type PlanEnd, PlanRun, PredicateError, type RunPlanOptions, stateOrNull, warn } from './run';
import { escapeAfterRun, escapeRefusal, isFlee, leaveFight, onlyWalkedShort, refusedUnderAttack } from './escape';
import { fightGoesOn } from './fight-on';
import { type Selection, selectPhase } from './select';
import { pauseLone, settleCombatFlag, settlePhase } from './settle';
import { type Reads, recordReads, viewOf } from './view';

/** `TaskResult.endedBy` of a run the death guard ended. */
const DEATH_GUARD = guardLabel('death');
const PHASE_UNTIL = 'until met';
const PLAN_UNTIL = 'plan until met';
/** Ticks a plan's way out may take once it would end: the Slayer flee from the Death Plateau pocket takes about 275. */
export const WAY_OUT_TICKS = 500;

export async function runPlan(def: PlanDef, opts: RunPlanOptions): Promise<PlanResult> {
    const result = await playPlan(def, opts);
    // A run that starts in the tick of the death message takes it for its own death: the next leg would end at once.
    const { nextTick, state } = opts;
    if (result.code === 'died' && nextTick && diedSince(state(), state().tick)) await nextTick().catch(() => null);
    return result;
}

/** Every end of a plan: no prayer left to a phase that never came stays on, but for one the epilogue is to have. */
async function finish(run: PlanRun, end: PlanEnd): Promise<PlanResult> {
    await dropOwedPrayers(run);
    run.prayersKept = prayersKept(run);
    return finishPlan(run, end);
}

async function playPlan(def: PlanDef, opts: RunPlanOptions): Promise<PlanResult> {
    const parsed = parsePhases(def);
    const run = new PlanRun(def, opts, paramsOf(def, parsed));

    opts.onKillable?.(reason => killedResult(run, reason));
    logStart(run);
    const refused = refusal(run, parsed);
    if (refused) return finish(run, refused);
    noteFoundPrayers(run);
    const heldUp = await declineOldTrade(run);
    if (heldUp) return finish(run, heldUp);
    // A bot that woke hurt gets fit before anything else: the kit is a fetch, on which the low-HP guard stands down.
    const stopOf = (helper: Phase) => new PhaseStop(run, helper);
    while (await wakeUp(run, stopOf)) run.first = observe(run, opts.state());
    // The kit before the needs: a tool left in the bank is fetched, so neither the needs nor a phase's preflight refuse it.
    const kit = await fetchKit(run, run.first);
    if ('end' in kit) return finish(run, kit.end);
    const short = shortAtStart(run, kit.started);
    if (short) return finish(run, short);

    const rails = new Rails(def, opts, run.first);
    /** Waits out a leftover combat flag instead of ending the plan with nothing to do; false when `end` stands. */
    const putOff = async (end: PlanEnd, s: BotWorldState | null): Promise<boolean> => {
        if (!opts.nextTick || !rails.waitsForFlag(end, s)) return false;
        run.ran.add('combat-flag wait');
        await dropOwedPrayers(run);
        await settleCombatFlag(run);
        return true;
    };
    /** The phase whose run is in progress, named when the run throws. */
    let running: Phase | null = null;
    /** The phase just refused under attack and where, to be run again if the escape left no phase applying. */
    let fled: Refused | null = null;
    /** The phase a pack slot was just freed for: run next, whatever its `when` says of what was given up. */
    let roomFor: Selection | null = null;
    try {
        for (;;) {
            await dropOwnPrayers(run);
            const s = observe(run, opts.state());
            run.rateLog.note();
            const selectedAt = run.now();
            const stopped = diedBetweenPhases(run, s) ?? stopMet(run, s, selectedAt);
            if (stopped) return await endPlan(run, stopped);
            const v = viewOf(run, s);
            const planReads: Reads = {};
            const over = planOver(run, s, v, planReads);
            if (over) return await endPlan(run, over);
            if (await wakeUp(run, stopOf)) continue;
            if (run.kitOwed) {
                const late = await fetchKit(run, s);
                if ('end' in late) return await endPlan(run, late.end);
                if (late.started !== s) continue;
            }

            const chosen: Selection | null =
                unlessMet(roomFor, v) ??
                selectPhase(run, s, v, rails.skip, planReads) ??
                (rails.skipYields ? selectPhase(run, s, v, null, planReads) : null) ??
                stillWanted(fled, s, v);
            if (chosen && (await healUp(run, chosen.phase, stopOf))) continue;
            const escaped: Refused | null = fled;
            fled = null;
            roomFor = null;
            if (!chosen) {
                const missing = def.missing ? ask(null, 'missing', () => def.missing!(v)) : [];
                const none: PlanEnd = {
                    status: 'failed',
                    reason: `no phase applies${missing.length ? `, still wanted: ${missing.join(', ')}` : ''}${escaped !== null ? ' after an escape from an attack' : ''}${lastRun(run, ' (last: ', ')')}`,
                    code: 'no-phase',
                };
                if (await putOff(none, s)) {
                    fled = escaped;
                    continue;
                }
                const dead = deadEndOf(run, s);
                return finish(
                    run,
                    dead === undefined
                        ? none
                        : { ...none, reason: `dead end "${dead}": ${none.reason}`, ranOut: true, deadEnd: dead },
                );
            }
            const { phase, summary } = chosen;
            const slot = needsSlot(phase, v) && !run.roomMade.has(phase.name) ? spareSlot(run, v) : null;
            if (slot) {
                run.ran.add('slot freed');
                await freeSlot(run, chosen, slot);
                roomFor = chosen;
                continue;
            }
            const observes = phase.task.observes === true;
            const skipped = rails.skip;
            // A look between an acting run and the next leaves that run's skip for the next acting selection.
            if (!observes) rails.skip = null;

            // Read now: the view's counts move as the run is added.
            const startedAt = progressAt(run, v);
            run.say(`phase ${run.loops + 1}: ${phase.name}`);
            running = phase;
            run.holdsDialog = false;
            run.journalChanged = false;
            const stop = new PhaseStop(run, phase);
            /** The run ended in a fight that the phase chosen on its last state goes on with. */
            let taken = false;
            let given: unknown;
            const ended = await runPhase(
                run,
                phase,
                {
                    params: () =>
                        (given = atCounter(
                            run,
                            phase,
                            run.walkOuts.begin(phase, lootWanted(def, phase, keepKit(def, phase, s, v), v), s),
                        )),
                    state: s,
                    at: selectedAt,
                },
                {
                    externalStop: st => stop.check(st),
                    // A fight the next phase can take, or that a plan ending here has a way out of, is that phase's:
                    // waiting it out only costs ticks and HP.
                    handsOver: end => {
                        if (stop.error) return false;
                        if (stop.planEnd) return leavesFight(stop.planEnd) && !!wayOutNow(run);
                        const now = stateOrNull(run);
                        taken = !!now && fightGoesOn(run, phase, end, v, now, rails.skip);
                        // shot at where a flee led it: `escapeAfterRun` gets it out of reach, which no wait does
                        return taken || (!!now && isFlee(phase, given) && shotAt(now));
                    },
                    now: stop.now,
                    ...(opts.unsafeEnd && { unsafeEnd: st => !!stop.planEnd && opts.unsafeEnd!(st) }),
                    ...(phase.carry && { carry: phase.carry }),
                },
            );
            const { result } = ended;
            noteOwnPrayers(run, result);
            const walking = run.walkOuts.ran(phase, result);
            // Under attack the engine starts no task that cannot fight or flee: get out, then choose again.
            if (refusedUnderAttack(result)) {
                run.ran.add('escape');
                const cannot = await escapeRefusal(run, phase.name, ended);
                running = null;
                if (cannot) return finish(run, cannot);
                rails.skip = skipped;
                rails.interrupted();
                fled = { entry: chosen, at: s };
                continue;
            }
            run.escapes.delete(phase.name);
            running = null;
            run.holdsDialog = result.holdsDialog === true;
            /** What the run read changed a journal: progress the idle signature does not see. */
            const journalMoved = run.journalChanged;
            // Aged before the settle, so a journal still open in the settle's reads is a sight after the run.
            if (!observes) run.journalSeen.aged();
            addRun(run, summary, ended);
            const now = viewOf(run, stateOrNull(run) ?? s);
            const cut = stop.planEnd !== null || stop.error !== null || stop.phaseUntil;
            const packFull = !cut && endedPackFull(phase, result, now, ended.startTick);
            const spare = packFull && !run.roomMade.has(phase.name) ? spareSlot(run, now) : null;
            if (spare) {
                emitPhaseEnd(run, phase.name, ended);
                run.ran.add('slot freed');
                await freeSlot(run, chosen, spare);
                roomFor = chosen;
                rails.skip = skipped;
                rails.interrupted();
                continue;
            }
            if (!packFull) run.roomMade.delete(phase.name);
            run.teleportsLeftOut += Number(result.diagnostics?.teleportsLeftOut ?? 0);
            run.soldOut.set(phase.name, lacksToWaitFor(result));
            if (phase.task.name === shop.name)
                for (const [item, n] of Object.entries(result.inventoryDelta))
                    if (n > 0) run.bought.set(item.toLowerCase(), (run.bought.get(item.toLowerCase()) ?? 0) + n);
            if (!observes) run.last = lastOf(phase, result);
            countNames(run, phase, result, v, now);

            const planEnd = endsPlan(phase, result, stop);
            let decision: OnFailDecision | undefined;
            let elsewhere = false;
            let waits = false;
            let lone: boolean | PlanEnd = false;
            try {
                // onFail is consulted only for a failed or stuck run the plan can go on from.
                if (result.status !== 'done' && !planEnd) {
                    elsewhere = !!phase.elsewhere && ask(phase, 'elsewhere', () => phase.elsewhere!(result, v));
                    decision = elsewhere ? 'retry' : onFailOf(run, phase, result, v);
                }
                lone =
                    !planEnd &&
                    rails.waitsForLone({
                        phase,
                        result,
                        decision,
                        phaseUntil: stop.phaseUntil,
                        before: s,
                        now: now.state,
                        progress: { before: startedAt, after: progressAt(run, now) },
                    });
                // the plan chooses again, whatever `onFail` and `maxFails` say: a leg that ends here would not get its new login
                if (stop.noGain && decision === 'fail') decision = 'retry';
                if (stop.noGain && decision === 'continue') rails.skipIfOther(phase.name);
                waits = lone === true || (!planEnd && rails.waitsForOthers(phase, result, decision, now.state));
                if (waits) run.ran.add(lone ? 'lone-wait' : 'crowded');
                if (waits && decision) decision = 'retry';
            } finally {
                // A throwing onFail ends the plan in error; the run still ended, so its end is logged first.
                emitPhaseEnd(run, phase.name, ended, decision);
            }
            const end =
                planEnd ??
                rails.refusedAgain(phase, result) ??
                (typeof lone === 'object'
                    ? lone
                    : waits || stop.noGain || elsewhere
                      ? null
                      : rails.failed(phase, result, decision));
            if (end) return await endPlan(run, end);
            const hurt = await escapeAfterRun(run, phase, result, taken);
            if (hurt) return finish(run, hurt);

            // Settled before any rail judges the run: every selection reads a world that stopped changing. Not under attack with
            // a phase to go on: it changes with every hit there, and no guard eats while it is read.
            const left = stateOrNull(run);
            const after =
                taken && left && isAttacked(left)
                    ? left
                    : await settlePhase(run, phase, left, { walking, ownEnd: result.status === 'done' && !cut });
            if (lone) {
                await pauseLone(run);
                continue;
            }
            const nowhere = observes
                ? rails.looked(phase.name, journalMoved)
                : rails.acted({
                      phase,
                      result,
                      decision,
                      phaseUntil: stop.phaseUntil,
                      before: s,
                      left,
                      after,
                      ...(def.progress && {
                          progress: { before: startedAt, after: progressAt(run, viewOf(run, after ?? s)) },
                      }),
                      untilHolds: () => untilHolds(run, after ?? s),
                      deadEnd: () => deadEndOf(run, after ?? s),
                  });
            if (nowhere && !(await putOff(nowhere, after))) return finish(run, nowhere);
        }
    } catch (e) {
        if (e instanceof PredicateError) return finish(run, { status: 'error', reason: e.message });
        run.emit({ type: 'exception', message: errMessage(e), stack: errStack(e) });
        const what = running ? `phase "${running.name}"` : 'plan';
        return finish(run, { status: 'error', reason: `${what} threw: ${errMessage(e)}` });
    }
}

/**
 * The phase to leave by when the plan would end with the bot in a fight: the first whose `atStop` holds. None for a bot
 * out of one, or low on HP with no food (the epilogue, which teleports, acts at once). A throwing predicate gives none:
 * the plan is ending, and the epilogue still follows.
 */
function wayOut(run: PlanRun, s: BotWorldState) {
    // Poison's hits are no fight to leave.
    if (!s.player || !embattled(s)) return undefined;
    if (lowForAttackers(s) && !findFood(s)) return undefined;
    try {
        const v = viewOf(run, s);
        const entry = run.entries.find(({ phase }) => !!phase.atStop && ask(phase, 'atStop', () => phase.atStop!(v)));
        return entry && { ...entry, v };
    } catch (e) {
        if (!(e instanceof PredicateError)) throw e;
        run.say(e.message);
        return undefined;
    }
}

function wayOutNow(run: PlanRun) {
    const s = stateOrNull(run);
    return s ? wayOut(run, observe(run, s)) : undefined;
}

/** An end the plan chose itself, with the bot fit to walk out of a fight first. */
const leavesFight = (end: PlanEnd) => end.status === 'done' || end.code === NO_GAIN_CODE;

/**
 * Ends the plan with `end`. A `done` one, or one for want of a gain, that finds the bot fighting where a phase says how to get out runs that phase
 * first, at most WAY_OUT_TICKS; what is still hitting the bot after it is the epilogue's (lib/epilogue.ts). A way out
 * that did not end done is named in the reason; a death or an error in it is the plan's end. One for want of a gain that is
 * still attacked with no such phase disengages: a new login follows, and a fight holds a logout up.
 */
async function endPlan(run: PlanRun, end: PlanEnd): Promise<PlanResult> {
    const out = leavesFight(end) ? wayOutNow(run) : undefined;
    const s = stateOrNull(run);
    if (!out && s && end.code === NO_GAIN_CODE && isAttacked(s))
        return finish(run, (await leaveFight(run, end.phase ?? 'plan', 'ended')) ?? end);
    if (!out || !s) return finish(run, end);
    const { phase, summary, v } = out;
    const failedOut = (why: string) => {
        run.say(`way out ${phase.name}: ${why}`);
        return finish(run, { ...end, reason: `${end.reason}; way out ${phase.name}: ${why}` });
    };
    run.ran.add('way out');
    run.say(`${end.reason} in a fight: leaving by phase ${phase.name} first (at most ${WAY_OUT_TICKS} ticks)`);
    const from = s.tick;
    // As before any run: a dialog held by the last one is not held through this one.
    run.holdsDialog = false;
    try {
        const ended = await runPhase(
            run,
            phase,
            { params: () => keepKit(run.def, phase, s, v), state: s },
            {
                now: run.now,
                externalStop: st => (st.tick - from >= WAY_OUT_TICKS ? `no way out in ${WAY_OUT_TICKS} ticks` : null),
                handsOver: () => true,
                ...(phase.carry && { carry: phase.carry }),
            },
        );
        addRun(run, summary, ended);
        emitPhaseEnd(run, phase.name, ended);
        const { result } = ended;
        if (result.endedBy === DEATH_GUARD) {
            const reason = `${phase.name}: ${result.reason.replace(`${DEATH_GUARD}: `, '')}`;
            return finish(run, { status: 'failed', code: 'died', phase: phase.name, reason });
        }
        if (result.status === 'error')
            return finish(run, { status: 'error', phase: phase.name, reason: `${phase.name}: ${result.reason}` });
        const arrived = result.status === 'done' && !result.reason.startsWith('no way out');
        return arrived ? finish(run, end) : failedOut(result.reason);
    } catch (e) {
        // The plan is ending all the same, and the epilogue still has to follow it.
        run.emit({ type: 'exception', message: errMessage(e), stack: errStack(e) });
        return failedOut(`threw: ${errMessage(e)}`);
    }
}

function logStart(run: PlanRun): void {
    const { def, opts } = run;
    const { stops } = opts;
    run.emit({
        type: 'start',
        plan: def.name,
        bot: opts.botName,
        ...(def.method && { method: def.method }),
        ...(def.method && def.rateSkill && { rateSkill: def.rateSkill }),
        ...tickRateFields(opts.tickRate?.get()),
        phases: run.params.phases,
        requires: Object.keys(def.requires ?? {}),
        ...(def.needs?.length ? { needs: def.needs.map(needLabel) } : {}),
        ...(def.bankNeeds?.length ? { bankNeeds: def.bankNeeds.map(needLabel) } : {}),
        ...(def.kit?.length ? { kit: def.kit.map(needLabel) } : {}),
        stops,
    });
    run.rateLog.started();
    run.say(
        `start: ${def.phases.map(p => p.name).join(', ')}${stops.length ? ` until ${stops.map(describeStop).join(' | ')}` : ''}`,
    );
}

/** Why the plan is refused before it acts: a typo in a param or a stop fails it now, not after an hour of its first phase. */
function refusal(run: PlanRun, parsed: ParsedPhase[]): PlanEnd | null {
    const invalid = invalidParams(run.def, parsed);
    if (invalid.length) return { status: 'error', reason: invalid[0]! };
    try {
        validateStops(run.opts.stops, run.first);
    } catch (e) {
        return { status: 'error', reason: errMessage(e) };
    }
    return null;
}

/** The `needs` the start is short of. Start-only (a resumed plan has used some up); `needsUnless` also cancels the later bankNeeds check. */
function shortAtStart(run: PlanRun, started: BotWorldState): PlanEnd | null {
    const { needs, needsUnless } = run.def;
    if (!needs?.length && !run.bankNeedsPending) return null;
    try {
        const v = viewOf(run, started);
        if (needsUnless && ask(null, 'needsUnless', () => needsUnless(v))) {
            run.bankNeedsPending = false;
            return null;
        }
    } catch (e) {
        if (e instanceof PredicateError) return { status: 'error', reason: e.message };
        throw e;
    }
    return shortOf(shortNeeds(started, needs ?? []));
}

const shortOf = (short: string[]): PlanEnd | null =>
    short.length ? { status: 'failed', reason: `plan needs ${short.join(', ')}`, code: 'plan-needs' } : null;

/** `before`, the last acting phase run and how it ended, `after`; empty before the first. */
const lastRun = ({ last }: PlanRun, before: string, after = '') =>
    last ? `${before}${last.phase} ${last.status}: ${last.reason}${after}` : '';

/**
 * A respawn no phase reported (between two phase runs): the plan's inventory and position assumptions died with the bot,
 * so the runner must look, not carry on.
 */
function diedBetweenPhases(run: PlanRun, s: BotWorldState): PlanEnd | null {
    const respawns = (s.player?.respawnCount ?? 0) - run.respawnsBefore;
    if (respawns <= 0) return null;
    return {
        status: 'failed',
        code: 'died',
        reason: `died between phases (${respawns} respawn${respawns === 1 ? '' : 's'} since the plan started)${lastRun(run, '; last: ')}`,
    };
}

/** One of the plan's `--until` stops, as of the clock read `at`. */
function stopMet(run: PlanRun, s: BotWorldState, at: number): PlanEnd | null {
    const reason = checkStops(run.opts.stops, s, run.ledger.xpBefore, at - run.startedAt, run.planTicks);
    return reason ? { status: 'done', reason } : null;
}

/** What the plan itself says ends it before a phase is chosen: its `until`, `requires`, then `bankNeeds` once the bank was seen. */
function planOver(run: PlanRun, s: BotWorldState, v: PlanView, planReads: Reads): PlanEnd | null {
    const { def } = run;
    const { until, requires = {}, bankNeeds = [], alerts = {} } = def;
    for (const [message, holds] of Object.entries(alerts))
        if (!run.warnings.has(message) && ask(null, `alert "${message}"`, () => holds(v))) warn(run, message);
    if (until && ask(null, 'until', () => until(recordReads(v, planReads))))
        return { status: 'done', reason: PLAN_UNTIL };
    for (const [need, holds] of Object.entries(requires))
        if (!ask(null, `requires "${need}"`, () => holds(v))) {
            const deadEnd = deadEndOf(run, s);
            return {
                status: 'failed',
                reason: `plan requires ${need}`,
                code: 'plan-requires',
                ...(deadEnd !== undefined && { deadEnd }),
            };
        }
    const lacks = def.lacks ? ask(null, 'lacks', () => def.lacks!(v)) : [];
    if (lacks.length) return shortOf([...lacks]);
    // a record handed in does not count as seen: a plan may gather what it needs before its first open
    const first = run.bankNeedsPending && (run.opts.bank === undefined || run.bankOpened);
    const banked = first || run.bankSeenAgain ? run.bankSeen.counts() : null;
    if (!banked) return null;
    const asked = bankNeeds.filter(({ when }) =>
        when ? ask(null, 'bankNeeds when', () => when(v)) : run.bankNeedsPending,
    );
    run.bankNeedsPending = false;
    run.bankSeenAgain = false;
    const open = asked.filter(n => !n.unless || !ask(null, `unless of ${needLabel(n)}`, () => n.unless!(v)));
    const wanted = open.filter(n => n.optional);
    for (const short of shortBankNeeds(s, banked, wanted)) warn(run, `short for the whole run: ${short}`);
    const required = open.filter(n => !n.optional);
    return shortOf(shortBankNeeds(s, banked, required));
}

/** A phase refused under attack, and the state it was refused in. */
interface Refused {
    entry: Selection;
    at: BotWorldState;
}

/**
 * The refused phase again though its `when` is false, when all the escape did was walk a short way off its spot (so
 * its `when` is taken to have gated on the spot; one on HP above the eat line is not re-checked). After anything more,
 * the `when` stands. Never once its `until` holds.
 */
function stillWanted(refused: Refused | null, s: BotWorldState, v: PlanView): Selection | null {
    return refused && onlyWalkedShort(refused.at, s) ? unlessMet(refused.entry, v) : null;
}

/** `entry`, unless its phase's `until` holds by now. */
function unlessMet(entry: Selection | null, v: PlanView): Selection | null {
    const until = entry?.phase.until;
    return until && ask(entry.phase, 'until', () => until(v)) ? null : entry;
}

/** The plan's `progress` as the idle rail compares it; a throwing one reads as no change (select.ts logs it). */
function progressAt({ def }: PlanRun, v: PlanView): string {
    try {
        return String(def.progress?.(v) ?? '');
    } catch {
        return '';
    }
}

/** Whether the plan's `until` holds on `s`. */
function untilHolds(run: PlanRun, s: BotWorldState): boolean {
    const { until } = run.def;
    return !!until && ask(null, 'until', () => until(viewOf(run, s)));
}

/** The first of the plan's `deadEnds` that holds on `s`. */
function deadEndOf(run: PlanRun, s: BotWorldState): string | undefined {
    const v = viewOf(run, s);
    return Object.entries(run.def.deadEnds ?? {}).find(([name, holds]) =>
        ask(null, `dead end "${name}"`, () => holds(v)),
    )?.[0];
}

/**
 * The external stop of one phase run: the plan's stops, the plan's `until` and the phase's own, checked at every tick of
 * it. It must not throw: a throw would end the phase as the engine's generic error rather than the plan's, which names
 * the predicate.
 */
class PhaseStop {
    /** The plan ends with this phase run. */
    planEnd: PlanEnd | null = null;
    /** A predicate threw. */
    error: string | null = null;
    /** The phase's own `until` ended it. */
    phaseUntil = false;
    /** It gained nothing for too long, and the plan may choose once more. */
    noGain = false;
    /**
     * The phase's latest clock read. The engine reads the clock at the top of each check and then calls externalStop,
     * which uses that read rather than one of its own. The CLI's clock reads through the phase's driver, so its recording
     * holds every read, and the replay's externalStop reads none: an extra read here would put the replay out of step
     * with it.
     */
    private checkedAt: number;

    constructor(
        private readonly run: PlanRun,
        private readonly phase: Phase,
    ) {
        this.checkedAt = run.startedAt;
    }

    /** One clock for the plan's stops and the phase's watchdog and durations. */
    readonly now = () => (this.checkedAt = this.run.now());

    /** The plan's `--until` stops alone. */
    planStop(s: BotWorldState): string | null {
        this.planEnd = stopMet(this.run, s, this.checkedAt);
        return this.planEnd?.reason ?? null;
    }

    check(state: BotWorldState): string | ExternalEnd | null {
        const { run, phase } = this;
        const s = observe(run, state);
        const stopped = this.planStop(s);
        if (stopped) return stopped;
        try {
            const v = viewOf(run, s);
            const planUntil = run.def.until;
            const phaseUntil = phase.until;
            if (planUntil && ask(null, 'until', () => planUntil(v))) {
                this.planEnd = { status: 'done', reason: PLAN_UNTIL };
                return PLAN_UNTIL;
            }
            if (!phaseUntil || !ask(phase, 'until', () => phaseUntil(v))) return this.gainless(s);
            this.phaseUntil = true;
            return PHASE_UNTIL;
        } catch (e) {
            this.error = errMessage(e);
            return this.error;
        }
    }

    /** The end of a run in a stretch without a gain that is too long (lib/gain-watch.ts), and in time the plan's. */
    private gainless(s: BotWorldState): ExternalEnd | null {
        const { gains, def } = this.run;
        const { name } = this.phase;
        if (!gains.over(def.noGain?.ticks)) return null;
        // the low-HP guard eats first; with nothing left to eat there is no better moment to wait for
        if (isAttacked(s) && lowForAttackers(s) && findFood(s)) return null;
        const end = { reason: `no gain (XP, a quest, an item) for ${gains.quiet} ticks`, code: NO_GAIN_CODE } as const;
        if (gains.strike(++this.run.gainlessEnds >= NO_GAIN_ENDS))
            this.planEnd = { status: 'stuck', code: end.code, phase: name, reason: `${name}: ${end.reason}` };
        else this.noGain = true;
        return end;
    }
}

/** How a phase run ends the plan whatever `onFail` says: an error, a death, or the plan's own end met during it. */
function endsPlan({ name }: Phase, result: TaskResult, stop: PhaseStop): PlanEnd | null {
    if (stop.error) return { status: 'error', reason: stop.error };
    if (result.status === 'error') return { status: 'error', reason: `${name}: ${result.reason}` };
    // A death: the runner has to see what happened. The engine's reason is `<guard>: <why>`; the phase name already says who died.
    if (result.endedBy === DEATH_GUARD)
        return { status: 'failed', reason: `${name}: ${result.reason.replace(`${DEATH_GUARD}: `, '')}`, code: 'died' };
    // A phase that did not end done (a guard failing the settle, or any other failure on that tick) fails the ending plan.
    if (stop.planEnd)
        return result.status === 'done' || stop.planEnd.code === NO_GAIN_CODE
            ? stop.planEnd
            : { status: result.status, reason: `${name}: ${result.reason}` };
    return null;
}

function onFailOf(run: PlanRun, phase: Phase, result: TaskResult, v: PlanView): OnFailDecision {
    const onFail = phase.onFail ?? run.def.defaults?.onFail ?? 'fail';
    const decision = typeof onFail === 'function' ? ask(phase, 'onFail', () => onFail(result, v)) : onFail;
    return decision === 'continue' || decision === 'retry' ? decision : 'fail';
}

/** The phase run as the next selection's `v.last`. */
const lastOf = (phase: Phase, result: TaskResult): PlanView['last'] => ({
    phase: phase.name,
    status: result.status,
    reason: result.reason,
    ...(result.code !== undefined && { code: result.code }),
    ...(result.endedBy !== undefined && { endedBy: result.endedBy }),
});

function countNames(run: PlanRun, phase: Phase, result: TaskResult, v: PlanView, now: PlanView): void {
    const { counts } = phase;
    if (!counts) return;
    for (const name of ask(phase, 'counts', () => counts(result, v, now))) {
        run.counted.set(name, run.count(name) + 1);
        if (run.def.keptCounts?.includes(name)) run.pace.keepCount(name, run.count(name));
    }
}
