// A phase the engine refuses to start because the bot is under attack is no failure of the phase: the runner gets the
// bot out of the fight (a `disengage` phase run of its own) and the plan chooses again. Such a run is not added to its
// phase's summary, so `v.runs`, `v.last`, `onFail` and the rails never see it. A phase that ran and failed counts as
// any failure does, but one that leaves the bot low on HP and under attack is disengaged before the next choice: the
// engine ends a failed run with a single eat.
import type { BotWorldState } from '../../../sdk/types';
import { prayerActive, prayerIndex } from '../../actions/prayer';
import { shotAt } from '../epilogue/styles';
import { findFood, guardLabel, isAttacked, lowForAttackers } from '../interrupts';
import { countsDelta, inventoryCounts } from '../run-ledger';
import { hitsHard } from '../settle-protect';
import disengageTask from '../../tasks/disengage';
import { type Phase, phase as newPhase } from '../plan';
import type { TaskResult } from '../task';
import { FLICK_PRAYERS } from '../prayer-flick';
import { chebyshev } from '../util';
import { endApart, type FinishedRun, runPhase } from './phase-run';
import { giveOwedProtections, ownPrayersOn } from './own-prayers';
import { type PlanEnd, type PlanRun, stateOrNull } from './run';

/**
 * Escapes made for one phase before its next refusal fails the plan; a run of the phase that starts clears the count.
 * One the client went quiet in (no state for the driver's stall) is not counted: what refused the phase was the last
 * state from before the silence.
 */
export const MAX_ESCAPES = 3;
/** The name its runs have in the plan's log; no summary, as the kit fetch has none. */
export const ESCAPE_PHASE = 'escape-attack';

/** The engine's refusal to start a task while the bot is under attack. */
export const refusedUnderAttack = (r: TaskResult): boolean => r.code === 'under-attack';

/** A refused phase is run again, whatever its `when` says, only this near (tiles) to where it was refused. */
export const STILL_WANTED_TILES = 32;

/** Whether all an escape changed is that the bot walked a short way: nothing eaten or cast, HP fine, the same floor. */
export function onlyWalkedShort(from: BotWorldState, now: BotWorldState): boolean {
    const a = from.player;
    const b = now.player;
    if (!a || !b || a.level !== b.level || lowForAttackers(now)) return false;
    return (
        chebyshev({ x: a.worldX, z: a.worldZ }, { x: b.worldX, z: b.worldZ }) <= STILL_WANTED_TILES &&
        Object.keys(countsDelta(inventoryCounts(from), inventoryCounts(now))).length === 0
    );
}

/**
 * Handles `ended`, a run of `name` refused under attack: logs it, leaves it out of the plan's account and disengages.
 * The plan's end when the bot could not be got out, or the phase has used up its escapes; else null, to choose again.
 */
export async function escapeRefusal(run: PlanRun, name: string, ended: FinishedRun): Promise<PlanEnd | null> {
    const { result } = ended;
    endApart(run, name, ended);
    const escapes = run.escapes.get(name) ?? 0;
    const failed = (why: string): PlanEnd => ({
        status: 'failed',
        code: 'under-attack',
        phase: name,
        reason: `${name}: ${why}: ${result.reason}`,
    });
    if (escapes >= MAX_ESCAPES)
        return failed(`refused under attack ${escapes + 1} times (disengaged ${escapes} times)`);
    run.escapes.set(name, escapes + 1);
    run.say(`phase ${name} refused under attack: disengaging (${escapes + 1}/${MAX_ESCAPES})`);
    run.emit({ type: 'under-attack', phase: name, attempt: escapes + 1 });

    const r = await disengage(run);
    if (r.code === 'tick-stall') run.escapes.set(name, escapes);
    const over = escapeEnd(name, r);
    if (over) return over;
    // Out of the fight with only the poison left (a cure held was drunk): the plan goes on, and the low-HP guard eats against
    // it. Not with nothing to eat, though: the disengage found no bank either. Still attacked is tried again, up to the bound.
    if (r.code === 'poisoned') {
        const now = stateOrNull(run);
        if (!now || !findFood(now)) return failed(r.reason);
        run.say(`out of the fight, still poisoned (hp ${now.player?.hp}/${now.player?.maxHp}, food held): going on`);
    }
    return null;
}

/** A walk away from a fight (tasks/travel.ts `flee`). */
export const isFlee = (phase: Phase, params: unknown): boolean =>
    phase.task.name === 'travel' && (params as { flee?: boolean } | undefined)?.flee === true;

/**
 * After a run of `phase`, unless its task leaves that to the plan (`failsToPlan`), a bot still under attack disengages when
 * - the run did not end `done` and the bot is below the eat line: it eats until it is above the line or out of food;
 * - the run was a flee that ended `done`, or left the bot shot at or hit hard, and the next phase does not take the fight (`taken`):
 *   the plan would choose the same flee again.
 * The plan's end when the disengage died or broke; else null.
 */
export async function escapeAfterRun(
    run: PlanRun,
    phase: Phase,
    result: TaskResult,
    taken: boolean,
): Promise<PlanEnd | null> {
    const { name, task } = phase;
    const parsed = task.params.safeParse(result.params);
    if (parsed.success && task.failsToPlan?.(parsed.data)) return null;
    const s = stateOrNull(run);
    if (!s || !isAttacked(s)) return null;
    const inVain = !taken && isFlee(phase, result.params) && (result.status === 'done' || shotAt(s) || hitsHard(s));
    if (!inVain && (result.status === 'done' || !lowForAttackers(s))) return null;
    return leaveFight(run, name, `left the bot under attack at hp ${s.player?.hp}/${s.player?.maxHp}`);
}

/** Disengages after a run of `name` that `why`: the plan's end when that died or broke, else null. */
export async function leaveFight(run: PlanRun, name: string, why: string): Promise<PlanEnd | null> {
    run.say(`phase ${name} ${why}: disengaging`);
    run.emit({ type: 'under-attack', phase: name, attempt: 0 });
    return escapeEnd(name, await disengage(run));
}

/** A disengage that ends the plan: it broke, or the bot died in it. */
function escapeEnd(name: string, r: TaskResult): PlanEnd | null {
    if (r.status === 'error') return { status: 'error', reason: `${ESCAPE_PHASE}: ${r.reason}`, phase: name };
    if (r.endedBy === guardLabel('death'))
        return { status: 'failed', code: 'died', phase: name, reason: `${name}: ${r.reason}` };
    return null;
}

/** One `disengage` phase run, from the safe spot the plan last saw. */
async function disengage(run: PlanRun): Promise<TaskResult> {
    const safe = run.safe.spot();
    const poisonedAt = run.safe.poisonedAt?.();
    const landing = giveOwedProtections(run);
    const prayed = [...ownPrayersOn(run), ...landing.map(c => c.name)];
    const before = stateOrNull(run);
    const params = {
        ...(safe && { safe }),
        ...(typeof poisonedAt === 'number' && { poisonedAt }),
        ...(prayed.length > 0 && { prayed }),
        ...(landing.length > 0 && { landing }),
    };
    const escape: Phase = newPhase(disengageTask, params, { name: ESCAPE_PHASE });
    // Without the plan's ways: it prays and eats by itself, and two clickers would switch one prayer on and off again.
    const fled = await runPhase(
        run,
        escape,
        { params: () => params, state: run.seen ?? run.first },
        { now: run.now, ways: [] },
    );
    endApart(run, ESCAPE_PHASE, fled);
    // What it switched on and left on (the time ran out) is the next one's to switch off.
    const after = stateOrNull(run);
    for (const name of FLICK_PRAYERS) {
        const i = prayerIndex(name)!;
        if (before && after && prayerActive(after, i) && !prayerActive(before, i)) run.ownPrayers.add(i);
    }
    return fled.result;
}
