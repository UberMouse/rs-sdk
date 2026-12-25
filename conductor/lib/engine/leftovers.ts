// What a process before this one left behind in the game, cleared before the run's first step: an open modal, and prayers
// still on.
import type { BotWorldState } from '../../../sdk/types';
import type { ActionContext } from '../../actions/context';
import { clearStrayChoice, leftoverModal, strayChoice } from '../../actions/dismiss';
import { closeModalUntil } from '../../actions/modal';
import { prayerActive, PRAYERS, setPrayer } from '../../actions/prayer';
import { log, type Op } from '../../core/op';
import { isAttacked } from '../interrupts';
import type { Outcome } from '../task';
import { wayPrayerAt } from '../way';
import type { TaskRun } from './run';

/** What the run-start close of a leftover modal is reported as, in `stepRuns` and the step events. */
export const LEFTOVER_STEP = 'close-leftover';
/** What the run-start switching off of leftover prayers is reported as. */
export const LEFTOVER_PRAYERS_STEP = 'leftover-prayers';
/** Ticks the run-start close waits for the first of its two closes (closeModalUntil). */
export const LEFTOVER_CLOSE_TICKS = 5;
/** What a choice dialog found open at the start is called, when the task does not drive dialogs itself. */
const STRAY_CHOICE = 'choice dialog';

/** What `s` shows open that no step of `run` opened; null for nothing. */
export const leftOpen = ({ ctx }: TaskRun, s: BotWorldState): string | null =>
    leftoverModal(s) ?? (strayChoice(s) && !ctx.allowed?.includes('dialog') ? STRAY_CHOICE : null);

/**
 * Closes `what` (leftOpen), found open before the run's first step. A modal blocks loc and NPC
 * interaction, and no guard closes an op's own interface, a bank, a shop or a skill menu, so one left by
 * a killed run or a failed close would strand every later task. Bounded by closeModalUntil: two closes,
 * LEFTOVER_CLOSE_TICKS + 1 ticks. A stray choice dialog is declined or closed via clearStrayChoice instead.
 * One that stays open is logged and the run goes on.
 *
 * It runs after preflight, which therefore sees the modal still open, and under the critical guards
 * only (death, the Wilderness, and any task guard marked critical): the others act through the game,
 * which the open modal blocks (the low-HP guard's eat is refused under it, the interface guard would
 * race this close), and they get their turn at the first loop, at most LEFTOVER_CLOSE_TICKS + 1 ticks
 * later.
 */
export function* closeLeftover(ctx: ActionContext, what: string): Op<Outcome> {
    yield* log(`${what} left open before the run: clearing it`);
    if (what === STRAY_CHOICE) {
        const c = yield* clearStrayChoice(ctx);
        if (!c.ok) yield* log(`${what} left open before the run did not clear: ${c.message}`);
        return;
    }
    const r = yield* closeModalUntil(ctx, what, s => !leftoverModal(s), LEFTOVER_CLOSE_TICKS);
    if (!r.ok) yield* log(`${what} left open before the run did not close: ${r.message}`);
}

/** A prayer that keeps something off the bot: left on under attack. */
const isProtect = (name: string) => name.startsWith('Protect');

export const protectOn = (s: BotWorldState): boolean => PRAYERS.some((n, i) => prayerActive(s, i) && isProtect(n));

/**
 * Of the prayers on in `s`, those the opening step switches off. Under attack a protection stays, and the rest are not waited
 * for where the plan has them in hand (`owed`): its guard clicks them off beside whatever the run does. In a dangerous stretch
 * a protection stays too: it is the stretch's own, or the way clicks that one over it.
 */
export function leftoverPrayers({ opts, owed }: TaskRun, s: BotWorldState): string[] {
    const inStretch = !!opts.ways?.length && wayPrayerAt(s) !== null;
    const found = PRAYERS.filter((n, i) => prayerActive(s, i) && !(inStretch && isProtect(n)));
    if (!isAttacked(s)) return found;
    const inHand = owed.left(s).flatMap(o => (o.kept || o.found ? [] : [o.name]));
    return found.filter(n => !isProtect(n) && !inHand.includes(n));
}

/**
 * Switches off the prayers found on when the process's first task run starts. A run killed or crashed mid-fight leaves
 * its prayers on, and they drain the points to nothing while the next one walks or banks, with no altar in places
 * (Morytania). Under attack the protection prayers stay until a later task run starts in the clear: a run that flees
 * may turn nothing back on. All of them otherwise, the ones this task uses too: a task switches on what it wants itself, and `combat` then
 * switches off at its end what it switched on. Clicks as the epilogue and combat's cleanup do (setPrayer).
 */
export function* dropLeftoverPrayers(ctx: ActionContext, on: string[]): Op<Outcome> {
    yield* log(`${on.join(', ')} left on before the run: switching off`);
    for (const name of on) {
        const r = yield* setPrayer(ctx, name, false);
        if (!r.ok) yield* log(`${name} left on before the run did not switch off: ${r.message}`);
    }
}
