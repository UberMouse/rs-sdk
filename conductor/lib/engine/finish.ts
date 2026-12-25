// The end of a run: what is still done in the game once something has ended it, and the TaskResult it adds up to. Each
// step reads the state afresh, as the one before it took ticks. None of them throws: whatever fails here, the run has
// its result.
import type { BotWorldState } from '../../../sdk/types';
import type { ActionContext } from '../../actions/context';
import { dismiss } from '../../actions/dismiss';
import { eat } from '../../actions/eat';
import { prayerActive, prayerIndex } from '../../actions/prayer';
import { interpret, TickStall } from '../../core/interpret';
import { type Op, ticks, wait } from '../../core/op';
import { sleep } from '../env';
import { NO_GAIN_CODE } from '../gain-watch';
import {
    deathGuard,
    findFood,
    guardLabel,
    type GuardRun,
    inDanger,
    inFight,
    isAttacked,
    lowHpGuard,
} from '../interrupts';
import { playerAttack } from '../player-guard';
import { PRAYER_FLICK } from '../prayer-flick';
import { endWorld, gainsSince } from '../run-ledger';
import { defenceless, type SettleProtection, settleProtection } from '../settle-protect';
import type { TaskResult } from '../task';
import { isLowHp } from '../threat';
import { rateForResult, tickRateFields } from '../tick-rate';
import { errMessage } from '../util';
import { LANDING_TICKS, WAY_PRAYER } from '../way';
import { type End, engineEnd, unexpected } from './end';
import { RunGuards } from './guards';
import type { TaskRun } from './run';

/** Wall ms the result waits for a failure screenshot still in flight. */
export const SCREENSHOT_GRACE_MS = 250;
/** Ticks a `done` run that ends in a fight waits for it to end (60 s: long enough for one slow kill). */
export const SETTLE_TICKS = 100;
/** Told in the reason of a run whose fight was taken in the wait for its end; tools/lib/replay.ts reads the ticks back. */
export const handedOverAfter = (n: number | string): string => `fight handed over after ${n} ticks`;
/** Ticks a run with none after it waits for its prayers to go off: the click, and two more where it did not take. */
const OWED_TICKS = 12;

export async function finishRun(run: TaskRun, asked: End): Promise<TaskResult> {
    const { def, opts, ctx, owed, ways } = run;
    await landWayClick(run);
    const atStop = run.stateOrNull();
    const keepsDialog = asked.status === 'done' && !!atStop && run.holdsDialog(atStop);
    let fight = atStop && !keepsDialog ? fightAtEnd(run, asked, atStop) : 'none';
    let end = asked;
    if (fight === 'settle') {
        await runCleanup(run, 'beforeSettle');
        if (run.guards) ({ end, fight } = await settle(run, run.guards, asked));
    }
    const { status, reason, by, code } = end;
    const failed = status !== 'done';
    // Not awaited here: a client with no canvas answers only by timing out, which must not hold up the eat, the
    // result or a plan's next phase. It joins `screenshots` when it lands; the process settles it before it exits.
    const shot = failed ? run.takeScreenshot(status) : undefined;
    // Eating first: a slow onEnd must not delay it at low HP.
    if (by !== guardLabel(deathGuard.name) && !keepsDialog) await eatIfHurt(run);
    // A run that failed in the wait and is still attacked is in danger: its protection stays on for what gets the bot
    // out (`prayersLeftOn`), and so it does for the epilogue where the bot is not safe.
    const danger =
        !!run.stateOrNull() && ((failed && isAttacked(run.driver.state())) || !!opts.unsafeEnd?.(run.driver.state()));
    if (run.protection && !danger) await dropProtection(run, run.protection);
    await runCleanup(run, 'onEnd', fight === 'taken');
    const cleaned = run.stateOrNull();
    if (cleaned && run.wilderness) owed.handOn(cleaned, playerAttack(ctx).leftOn(cleaned));
    if (!opts.prayersGoOn) await landOwed(run);
    // A failed run that leaves the bot in danger waits for nothing more: the epilogue starts only after the result.
    const left = run.stateOrNull();
    const urgent = failed && !!left && inDanger(left);
    const rate = await rateForResult(opts.tickRate, urgent);
    run.rateLog.note();
    // A rendering client answers well inside this, so the result still names its screenshot.
    if (shot && !urgent) await Promise.race([shot, sleep(SCREENSHOT_GRACE_MS)]);

    const s = run.stateOrNull();
    const gains = gainsSince(run.ledger, s);
    const prayersLeftOn = s ? [...new Set([...(run.protection?.left(s) ?? []), ...ways.left(s)])] : [];
    const prayersOwed = s ? owed.handed(s) : run.given;
    const prayersKept = s && opts.unsafeEnd?.(s) ? [...new Set([...prayersLeftOn, ...owed.keptUp(s)])] : [];
    const extra = run.parsed.success ? readDiagnostics(run) : {};
    if (run.teleportsLeftOut) extra.diagnostics = { ...extra.diagnostics, teleportsLeftOut: run.teleportsLeftOut };
    const result: TaskResult = {
        task: def.name,
        bot: opts.botName,
        runId: opts.runId,
        ...(opts.partOf !== undefined && { partOf: opts.partOf }),
        ...tickRateFields(rate),
        status,
        reason,
        ...(by !== undefined && { endedBy: by }),
        ...(code !== undefined && { code }),
        params: ctx.params ?? opts.rawParams,
        durationMs: run.now() - run.startedAt,
        loops: run.loops,
        stepRuns: run.stepRuns,
        lastStep: run.lastStep,
        ...gains,
        ...endWorld(s),
        screenshots: run.screenshots,
        logFile: opts.logFile,
        ran: run.ran.report(),
        ...(extra.diagnostics && Object.keys(extra.diagnostics).length > 0 && { diagnostics: extra.diagnostics }),
        ...(extra.warnings && extra.warnings.length > 0 && { warnings: extra.warnings }),
        ...(keepsDialog && { holdsDialog: true as const }),
        ...(prayersLeftOn.length > 0 && { prayersLeftOn }),
        ...(prayersOwed.length > 0 && { prayersOwed: [...prayersOwed] }),
        ...(prayersKept.length > 0 && { prayersKept }),
    };
    for (const w of extra.warnings ?? []) run.say(`warning: ${w}`);
    run.emit({ type: 'result', ...result });
    run.say(`${status}: ${reason}`);
    return result;
}

/**
 * Whose the fight a run ends in is: `settle`, waited out here; `taken`, the plan's next phase goes on with it at once;
 * `none`: there is no fight, it is handed over by the task itself, or the run failed.
 */
function fightAtEnd(run: TaskRun, end: End, s: BotWorldState): 'settle' | 'taken' | 'none' {
    const { status, code } = end;
    if ((status !== 'done' && code !== NO_GAIN_CODE) || !inFight(s) || run.def.handsOver?.(run.ctx)) return 'none';
    if (isTaken(run, end, s)) return 'taken';
    // one that gained nothing waits for no fight: the plan chooses again or gets the bot away
    return status === 'done' ? 'settle' : 'none';
}

/** The caller goes on with the fight in `s`, which the run ended in (`ExecuteOptions.handsOver`). */
const isTaken = ({ opts, ledger }: TaskRun, { status, reason, code, by }: End, s: BotWorldState, waited = 0): boolean =>
    !!opts.handsOver?.(
        {
            status,
            reason,
            ...(code !== undefined && { code }),
            ...(by !== undefined && { endedBy: by }),
            ...gainsSince(ledger, s),
        },
        waited,
    );

/** Waits for a way's prayer click still landing: whoever clicks next reads the state it makes. */
async function landWayClick({ ways, driver, view, say }: TaskRun): Promise<void> {
    try {
        for (let n = 0; n < LANDING_TICKS && ways.landing(driver.state()); n++)
            await interpret(ticks(1), { driver: view });
    } catch (e) {
        say(`could not wait for the prayer: ${errMessage(e)}`);
    }
}

/**
 * The task's own cleanup (`TaskDef.beforeSettle`, `onEnd`), once, under no guards and no stops (the stop that ended the
 * run would fire again). Skipped when the params never parsed.
 */
async function runCleanup(run: TaskRun, hook: 'beforeSettle' | 'onEnd', fightTaken = false): Promise<void> {
    const cleanup = run.def[hook];
    if (!cleanup || !run.parsed.success) return;
    try {
        await interpret(cleanup(run.ctx, { fightTaken, prayers: run.owed }), { driver: run.view });
    } catch (e) {
        run.say(`${hook} failed: ${errMessage(e)}`);
    }
}

/**
 * Waits up to SETTLE_TICKS for the fight a `done` run ends in to end, or to be taken: who takes it is asked at every tick,
 * as one state may not show who attacks (an NPC changing its form, a hit laid to nobody). It waits
 * under the shared guards only and with no stops (the stop that ended the run would fire again);
 * TickStall still ends it. An abort guard that ends without an outcome (an eat) resumes the wait on
 * what is left of the budget; one that fails makes the run `failed`. The wait is protected (settle-protect.ts), and
 * an eat with no Prayer points left ends it while the attack goes on: the next phase fights on or gets away, and a plan
 * whose next phase is refused under attack disengages (plan/escape.ts).
 */
async function settle(run: TaskRun, guards: RunGuards, end: End): Promise<{ end: End; fight: 'taken' | 'none' }> {
    const { driver, view, firedAt, ways, owed, paramGuards } = run;
    const from = driver.state().tick;
    const over = (why: string) => ({ end: { ...end, reason: `${end.reason}; ${why}` }, fight: 'none' as const });
    const settled = (s: BotWorldState) =>
        over(inFight(s) ? `still in combat after ${SETTLE_TICKS} ticks` : `fight settled in ${s.tick - from} ticks`);
    const start = driver.state();
    const handed = [...ways.left(start), ...owed.notHeld(start, true)];
    run.protection = settleProtection(
        start,
        paramGuards.some(g => g.name === PRAYER_FLICK),
        run.opts.ways?.length || handed.length > 0 ? handed : null,
        owed.notHeld(start, false),
        (index, s) => owed.settling(index, s),
    );
    const { left: ours, guards: protecting } = run.protection;
    // One clicker for the ways' prayer: with the protection at work it is that one, which flicks it.
    const mine = protecting.length > 0 ? paramGuards.filter(g => !g.name.startsWith(WAY_PRAYER)) : paramGuards;
    // The run's own flick stands back for the protection's: two of them would click the same prayer.
    const own = [...guards.shared, ...mine].map(g =>
        g.name === PRAYER_FLICK
            ? { ...g, when: (s: BotWorldState, r: GuardRun) => ours(s).length === 0 && g.when(s, r) }
            : g,
    );
    const active = guards.wrapped([...own, ...protecting]);
    try {
        for (;;) {
            const left = SETTLE_TICKS - (driver.state().tick - from);
            if (left <= 0) return settled(driver.state());
            const r = await interpret(
                wait('settle fight', s => !inFight(s) || (s.tick > from && isTaken(run, end, s, s.tick - from)), left),
                { driver: view, guards: active, firedAt },
            );
            if (r.kind === 'returned') {
                const { kind, state } = r.value;
                if (kind !== 'met' || !inFight(state)) return settled(state);
                await handProtectionOn(run, run.protection, state);
                const ticked = state.tick - from;
                return { end: { ...end, reason: `${end.reason}; ${handedOverAfter(ticked)}` }, fight: 'taken' };
            }
            if (r.kind === 'cancelled') return { end: unexpected('settle fight', r), fight: 'none' };
            const e = run.endOf(r.by, r.outcome);
            if (e) return { end: { ...e, reason: `${end.reason}; ${e.reason}` }, fight: 'none' };
            const s = driver.state();
            if (r.by === guardLabel(lowHpGuard.name) && defenceless(s))
                return over(
                    `still in combat after ${s.tick - from} ticks, left at hp ${s.player?.hp}/${s.player?.maxHp} with no Prayer points`,
                );
        }
    } catch (e) {
        const stalled = e instanceof TickStall;
        const why = stalled ? e.message : `settle fight threw: ${errMessage(e)}`;
        return {
            end: engineEnd(stalled ? 'stuck' : 'error', stalled ? 'tick-stall' : 'threw', `${end.reason}; ${why}`),
            fight: 'none',
        };
    }
}

/**
 * Leaves the bot above the low-HP line when food is at hand. A run can end on the
 * tick HP drops (a stop, the watchdog, a step's `done`, another guard's `fail`) before the low-HP
 * guard acts. Runs with no guards or stops, bounded by the ops' own tick limits and by TickStall.
 * Skipped under an open bank or shop: the game refuses the eat there, so it would only delay the result.
 */
async function eatIfHurt(run: TaskRun): Promise<void> {
    try {
        const s = run.stateOrNull();
        if (!s || s.bank.isOpen || s.shop.isOpen) return;
        if (isLowHp(s) && findFood(s) && !run.healing(s))
            await interpret(eatBeforeLeaving(run.ctx), { driver: run.view });
    } catch {
        // The result still reports the HP and combat state the bot was left in.
    }
}

/** Eats once if HP is still low, after clearing a dialog or informational modal that would swallow the eat. */
function* eatBeforeLeaving(ctx: ActionContext): Op<void> {
    yield* dismiss(ctx);
    const s = ctx.state();
    const food = isLowHp(s) ? findFood(s) : undefined;
    if (food) yield* eat(ctx, food);
}

/** What the wait prayed with goes to the run that takes the fight: up while it works, and no click waited for (lib/owed-prayers.ts). */
async function handProtectionOn(run: TaskRun, protection: SettleProtection, s: BotWorldState): Promise<void> {
    const ways = run.ways.left(s);
    run.protection = null;
    try {
        await interpret(protection.handOn(run.owed, s, ways), { driver: run.view });
    } catch (e) {
        run.say(`could not hand the protection on: ${errMessage(e)}`);
    }
}

async function dropProtection(run: TaskRun, protection: SettleProtection): Promise<void> {
    try {
        await interpret(protection.off(run.ctx, !!run.ctx.allowed?.includes('dialog')), { driver: run.view });
    } catch (e) {
        run.say(`could not end the protection: ${errMessage(e)}`);
    }
}

/**
 * With no run after this one: waits until the prayers it owes are off, under the shared guards, as the bot may still be
 * attacked (a low one eats).
 */
async function landOwed(run: TaskRun): Promise<void> {
    const { driver, view, firedAt, owed } = run;
    const start = run.stateOrNull();
    owed.taskOver();
    const done = (s: BotWorldState) => !s.inGame || owed.settled(s);
    if (!start || done(start)) return;
    try {
        // A run refused at its start has none yet, and owes the prayers all the same.
        const guards = run.guards ?? new RunGuards(run);
        const active = guards.wrapped([...guards.shared, owed.guard]);
        for (;;) {
            const left = OWED_TICKS - (driver.state().tick - start.tick);
            if (left <= 0 || done(driver.state())) break;
            const r = await interpret(wait('prayers off', done, left), { driver: view, guards: active, firedAt });
            if (r.kind !== 'aborted' || run.endOf(r.by, r.outcome)) break;
        }
    } catch (e) {
        run.say(`could not wait for the prayers to go off: ${errMessage(e)}`);
    }
    const s = run.stateOrNull();
    const on = s && !owed.settled(s) ? owed.left(s).filter(o => !o.kept && prayerActive(s, prayerIndex(o.name)!)) : [];
    if (on.length > 0) run.ctx.log(`prayers still on after the run: ${on.map(o => o.name).join(', ')}`);
}

/** The task's diagnostics hook: a throw is logged and the result carries none. */
function readDiagnostics(run: TaskRun): { diagnostics?: Record<string, unknown>; warnings?: string[] } {
    try {
        return run.def.diagnostics?.(run.ctx) ?? {};
    } catch (e) {
        run.say(`diagnostics failed: ${errMessage(e)}`);
        return {};
    }
}
