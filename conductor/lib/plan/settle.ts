// The reads a plan run takes off its phase runs: settlePhase after a phase run (PHASE_SETTLE_READS), settleXp after a plan that ended done (PLAN_SETTLE_TICKS), settleCombatFlag before one that ran out of phases ends, and the idleSignature both compare.
import type { BotWorldState } from '../../../sdk/types';
import { COMBAT_FLAG_TICKS } from '../combat-flag';
import { progressSignature } from '../engine/watch';
import { isAttacked } from '../interrupts';
import type { Phase } from '../plan';
import { observe, type PlanRun } from './run';
import { viewOf } from './view';

/** States a plan that ended done reads on for XP the client publishes a state late (a quest reward lump), see `settleXp`. */
export const PLAN_SETTLE_TICKS = 4;
/** Most states the runner reads after a phase run waiting for two in a row with one idleSignature, see `PlanDef.settle`. */
export const PHASE_SETTLE_READS = 5;

/**
 * What the idle rail compares: total XP, inventory and position. Not HP: a phase that only waited
 * while HP regenerated (or only lost some) has made no progress.
 */
export const idleSignature = (s: BotWorldState) => progressSignature(s, { hp: false });

/**
 * Tasks that end on an effect they saw (an item, XP, a spell) with the bot standing, so under tick-end publishing the end
 * state is already the settled one. Each has over 30 such ends in the recordings, none with its next phase changed by
 * the settle.
 * interact, talk, travel, wait and combat did (a ladder's move, a dialog that opens a tick later), and stay out, as do
 * woodcutting and mining: their "inventory is too full" and level-up messages arrive a tick after the run ends.
 */
const ENDS_SETTLED = new Set([
    'bank',
    'fletching',
    'herblore',
    'items',
    'journal',
    'kebabs',
    'pick',
    'pickup',
    'prayer',
    'shop',
    'slayer-master',
    'smithing',
    'spell-items',
    'spinning',
]);

/** Whether the end state of a phase run needs no settle. `ownEnd`: done by itself, not cut short by an `until` or a stop. */
export const endsSettled = (p: Phase, after: BotWorldState | null, ownEnd: boolean) =>
    ownEnd && after?.tickEnd === true && ENDS_SETTLED.has(p.task.name);

const COINS_ID = 995;

/**
 * What the no-progress-done count compares: idleSignature without Coins (spent each pass) and with the quest tab.
 * Position stays in, so a phase that walks on is progress.
 */
export const stableSignature = (s: BotWorldState) =>
    progressSignature(s, { hp: false, skipItems: [COINS_ID], quests: true });

/** The next published state, observed; null from a client that stopped publishing: the caller goes on from the last one. */
async function nextState(run: PlanRun): Promise<BotWorldState | null> {
    try {
        const s = await run.opts.nextTick?.();
        return s ? observe(run, s) : null;
    } catch {
        return null;
    }
}

/** Ticks between two tries of a `lone` phase: a loc without its option fails the run at once, in the same tick. */
const LONE_PAUSE_TICKS = 2;

/** Lets LONE_PAUSE_TICKS pass before a `lone` phase is chosen again (rails.waitsForLone). */
export async function pauseLone(run: PlanRun): Promise<void> {
    for (let i = 0; i < LONE_PAUSE_TICKS; i++) if (!(await nextState(run))) return;
}

/** Reads on until the combat flag is down, the bot is attacked after all, or COMBAT_FLAG_TICKS have passed. */
export async function settleCombatFlag(run: PlanRun): Promise<void> {
    run.say('nothing to do with the combat flag still up: waiting for it to drop');
    const from = run.seen!.tick;
    let s: BotWorldState | null;
    do s = await nextState(run);
    while (s?.player?.combat.inCombat && !isAttacked(s) && s.tick - from < COMBAT_FLAG_TICKS);
    run.emit({ type: 'flag-wait', ticks: run.seen!.tick - from });
}

/** Tasks whose rewards (XP, items, a closing dialog) are published after the state that ends them: a quest's hand-in. */
const REWARDS_LATE: ReadonlySet<string> = new Set(['talk', 'interact']);

/** Whether the run that follows can start now: `RunPlanOptions.handover` holds and nothing is still to come. */
function handsOver(run: PlanRun): boolean {
    const { handover } = run.opts;
    const last = run.entries.find(e => e.phase.name === run.lastPhase);
    if (!handover || !last || REWARDS_LATE.has(last.phase.task.name)) return false;
    try {
        return handover(viewOf(run, run.seen ?? run.first));
    } catch {
        return false;
    }
}

/**
 * Reads PLAN_SETTLE_TICKS more states before a plan that ended done builds its result: a reward lump (a quest's
 * XP) is granted in the server tick that flips the quest varp, but the client publishes the stat in a state after
 * the one carrying the varp, so it can land after the predicate that ended the plan holds, and the result is
 * the first-to-final difference. No fight to wait out and no guard: the bot is
 * idle once the plan is done, and a failing or erroring plan reports the world as it is. None when the run that
 * follows can start at once (handsOver): the 4 ticks were the whole cost of a route's leg change.
 */
export async function settleXp(run: PlanRun): Promise<void> {
    const { opts } = run;
    // No phase ran (loops === 0): there is no baseline state to settle against.
    if (!opts.nextTick || run.loops === 0 || handsOver(run)) return;
    for (let i = 0; i < PLAN_SETTLE_TICKS; i++) if (!(await nextState(run))) return;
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
    { walking, ownEnd }: { walking: boolean; ownEnd: boolean },
): Promise<BotWorldState | null> {
    const { opts } = run;
    const signature = walking ? (s: BotWorldState) => progressSignature(s, { hp: false, pos: false }) : idleSignature;
    if (!opts.nextTick || !(p.settle ?? run.def.settle ?? !endsSettled(p, after, ownEnd))) return after;
    let prev = after;
    let reads = 0;
    while (reads < PHASE_SETTLE_READS) {
        const s = await nextState(run);
        if (!s) break;
        reads++;
        const same = prev !== null && signature(prev) === signature(s);
        prev = s;
        if (same) break;
    }
    const changed = (after && signature(after)) !== (prev && signature(prev));
    if (reads > 1 || changed) run.emit({ type: 'settle', phase: p.name, reads, changed });
    return prev;
}
