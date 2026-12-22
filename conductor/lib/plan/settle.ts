// The reads a plan run takes off its phase runs: settlePhase after a phase run (PHASE_SETTLE_READS), settleXp after a plan that ended done (PLAN_SETTLE_TICKS), and the idleSignature both compare.
import type { BotWorldState } from '../../../sdk/types';
import { progressSignature } from '../engine';
import type { Phase } from '../plan';
import { observe, type PlanRun } from './run';

/** States a plan that ended done reads on for XP the client publishes a state late (a quest reward lump), see `settleXp`. */
export const PLAN_SETTLE_TICKS = 4;
/** Most states the runner reads after a phase run waiting for two in a row with one idleSignature, see `PlanDef.settle`. */
export const PHASE_SETTLE_READS = 5;

/**
 * What the idle rail compares: total XP, inventory and position. Not HP: a phase that only waited
 * while HP regenerated (or only lost some) has made no progress.
 */
export const idleSignature = (s: BotWorldState) => progressSignature(s, { hp: false });

const COINS_ID = 995;

/**
 * What the no-progress-done count compares: idleSignature without Coins (spent each pass) and with the quest tab.
 * Position stays in, so a phase that walks on is progress.
 */
export const stableSignature = (s: BotWorldState) =>
    progressSignature(s, { hp: false, skipItems: [COINS_ID], quests: true });

/**
 * Reads PLAN_SETTLE_TICKS more states before a plan that ended done builds its result: a reward lump (a quest's
 * XP) is granted in the server tick that flips the quest varp, but the client publishes the stat in a state after
 * the one carrying the varp, so it can land after the predicate that ended the plan holds, and the result is
 * the first-to-final difference. No fight to wait out and no guard: the bot is
 * idle once the plan is done, and a failing or erroring plan reports the world as it is.
 */
export async function settleXp(run: PlanRun): Promise<void> {
    const { opts } = run;
    // No phase ran (loops === 0): there is no baseline state to settle against.
    if (!opts.nextTick || run.loops === 0) return;
    for (let i = 0; i < PLAN_SETTLE_TICKS; i++) {
        let s: BotWorldState;
        try {
            s = await opts.nextTick();
        } catch {
            // A client that stopped publishing: the result reads the last state seen.
            return;
        }
        observe(run, s);
    }
}

/**
 * The world after a phase run once it stops changing (see `PlanDef.settle`), from `after`, the state read as the
 * run returned. Off the phase run: its driver reads none of these, so its recording and duration don't hold them.
 * After a run that left the bot walking (`walking`, a bank's way out) the position is left out: it changes until the
 * bot gets there, and waiting would stop it at the end of that click.
 */
export async function settlePhase(
    run: PlanRun,
    p: Phase,
    after: BotWorldState | null,
    walking: boolean,
): Promise<BotWorldState | null> {
    const { opts } = run;
    const signature = walking ? (s: BotWorldState) => progressSignature(s, { hp: false, pos: false }) : idleSignature;
    if (!opts.nextTick || !(p.settle ?? run.def.settle ?? true)) return after;
    let prev = after;
    let reads = 0;
    while (reads < PHASE_SETTLE_READS) {
        let s: BotWorldState;
        try {
            s = await opts.nextTick();
        } catch {
            // A client that stopped publishing: the selection reads the last state seen.
            break;
        }
        reads++;
        observe(run, s);
        const same = prev !== null && signature(prev) === signature(s);
        prev = s;
        if (same) break;
    }
    const changed = (after && signature(after)) !== (prev && signature(prev));
    if (reads > 1 || changed) run.emit({ type: 'settle', phase: p.name, reads, changed });
    return prev;
}
