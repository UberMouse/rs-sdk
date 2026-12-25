// The prayers a fight turns on, and what becomes of them as the run ends. Which to turn on is choices.ts's.
import { eat } from '../../actions/eat';
import { prayerActive, prayerIndex, setPrayer } from '../../actions/prayer';
import { log, type Op, ticks } from '../../core/op';
import { attackers, isUnlockPage } from '../../lib/interrupts';
import type { OwedPrayers } from '../../lib/owed-prayers';
import { onOnceLanded } from '../../lib/prayer-flick';
import { isProtection, prayerChoice, safeUnprotected } from './choices';
import { keptDialog, UNLOCK_PAGE_TICKS } from './dialog';
import { type CombatStep, type Ctx, PRAYER_FAILS } from './params';
import { fighting, pickTarget } from './targets';

export const prayersOn: CombatStep = {
    name: 'prayer-on',
    // Turned on once a target is picked (before the fight step walks to it and attacks) or a fight is on; a
    // restore and the stop for want of points do not wait for one.
    when: ctx => {
        const s = ctx.state();
        const choice = prayerChoice(s, ctx.params);
        if (choice.kind !== 'turn-on') return choice.kind !== 'none';
        return fighting(s) || attackers(s).length > 0 || !!pickTarget(s, ctx.params).target;
    },
    *run(ctx) {
        const choice = prayerChoice(ctx.state(), ctx.params);
        const outOfPrayer = { fail: 'out of prayer points', code: 'out-of-prayer' };
        if (choice.kind === 'stop') return outOfPrayer;
        if (choice.kind === 'drink') {
            const r = yield* eat(ctx, choice.item);
            if (r.ok) return void PRAYER_FAILS.clear(ctx);
            return PRAYER_FAILS.missWith(ctx, `could not drink ${choice.item.name}: ${r.message}`);
        }
        if (choice.kind !== 'turn-on') return;
        for (const name of choice.names) {
            // A protection the fight is not safe without: one retry of a click that does not take.
            const needed = () => isProtection(name) && !safeUnprotected(ctx.state(), ctx.params);
            // Noted ahead of the click: whatever cuts this step off, `onEnd` switches off what was clicked on.
            if (!ctx.memory.prayersTurnedOn.includes(name)) ctx.memory.prayersTurnedOn.push(name);
            ctx.memory.prayerPending = name;
            let r = yield* setPrayer(ctx, name, true);
            if (!r.ok && (r.reason === 'timeout' || r.reason === 'send-failed') && needed()) {
                yield* ticks(1);
                r = yield* setPrayer(ctx, name, true);
            }
            ctx.memory.prayerPending = null;
            if (r.ok) {
                PRAYER_FAILS.clear(ctx);
                yield* log(`prayer ${name} on`);
                continue;
            }
            // The points ran out under the click: the next look chooses again.
            if (r.reason === 'no-points') return;
            if (r.reason === 'level') return { fail: r.message };
            // The retry missed too: the bot stays unprotected.
            if (needed()) return { ...outOfPrayer, fail: `could not turn ${name} on: ${r.message}` };
            const failed = PRAYER_FAILS.missWith(ctx, `could not turn ${name} on: ${r.message}`);
            if (failed) return failed;
        }
    },
};

/**
 * The prayers this run turned on, off again, whatever ended the run (done, a stop, a failure); the points
 * drain while one is on. The clicks are sent and not waited for: what follows sees them through (lib/owed-prayers.ts), as
 * a run that ends under attack must not stand there. Not with `stopOnDialog`'s quest dialog open: every prayer click starts with
 * `if_close`, which would close the dialog left for the next phase (the prayers are named in its reason).
 * Without `stopOnDialog` no dialog is the run's to keep, so the click may close whatever is open.
 * `keepPrayersOn` leaves them on whatever ended the run (the plan's explicit choice), `'next-fight'` only when the
 * plan's next phase takes the fight: a run then finds them on, and they are its own to switch off all the same.
 */
export function* endPrayers(
    ctx: Ctx,
    { fightTaken, prayers }: { fightTaken: boolean; prayers: OwedPrayers },
): Op<void> {
    const { keepPrayersOn, stopOnDialog } = ctx.params;
    const { prayersTurnedOn, prayerPending } = ctx.memory;
    const s = ctx.state();
    const own =
        keepPrayersOn === 'next-fight'
            ? ctx.params.prayers
            : [...new Set([...prayersTurnedOn, ...prayers.takenOver(s)])];
    if (keepPrayersOn === true || (keepPrayersOn === 'next-fight' && fightTaken)) {
        const on = own.filter(n => onOnceLanded(ctx.params, s, prayerIndex(n) ?? -1));
        if (on.length === 0) return;
        yield* log(`keepPrayersOn: ${on.join(', ')} stays on, ${s.prayers.prayerPoints} points`);
        if (keepPrayersOn === true) prayers.keep(s, on);
        else prayers.handOn(s, on);
        return;
    }
    const clicked = ctx.memory.levelUpClickedAtTick;
    const unlock = clicked !== null && s.tick - clicked <= UNLOCK_PAGE_TICKS && isUnlockPage(s);
    if (stopOnDialog && keptDialog(s, unlock)) {
        const on = own.filter(n => prayerActive(s, prayerIndex(n) ?? -1));
        if (on.length > 0) yield* log(`dialog open, leaving prayers on: ${on.join(', ')}`);
        return;
    }
    yield* prayers.off(ctx.params, s, own);
    // A click on that the run's end cut off may land after it.
    if (prayerPending !== null && !prayerActive(s, prayerIndex(prayerPending)!)) prayers.watch(s, [prayerPending]);
}
