// How fast the work goes against what was planned for it: the one place both the page and an alarm take it from.
import { KIND_YIELD, REFERENCE_XP_PER_TICK, TURAEL_TASK } from '../slayer/yield';
import type { NowPace } from './now';

/** The share of the planned pace under which a Slayer task is slow. */
export const SLOW_SHARE = 0.6;
/** Under this it is behind the plan: said, but no alarm. */
export const BEHIND_SHARE = 0.9;
/** The way to the monster and back that every task has, beyond the kind's own overhead (lib/slayer/yield.ts). */
export const TASK_WAY_TICKS = 400;
/** No verdict before the plan would have had so many ticks at the monster. */
export const JUDGED_AFTER_TICKS = 400;

export interface SlayerPaceInput {
    key: string;
    /** Who gave it: Turael's tasks are worth less. */
    by: string | null;
    /** The kills of the whole task; null when not known. */
    total: number | null;
    /** Slayer XP and ticks since the task was said, trips and ways counted; `xp` null when not known. */
    xp: number | null;
    ticks: number;
    prayerDone: boolean;
}

/**
 * Null before a tick has passed. The planned figure is the kind's own row of KIND_YIELD over the whole task, its trips in it (the
 * Prayer and loot it also brings are left out, as they are of the real figure); for a kind without a row the average of the whole
 * plan, or of a Turael task. It is slow when it has brought under SLOW_SHARE of what it should have by now, the way there allowed for.
 * It is `poor` when the plan for the kind is itself under SLOW_SHARE of that average, however well the bot keeps to it.
 */
export function slayerPace(p: SlayerPaceInput): NowPace | null {
    if (p.xp === null || p.ticks <= 0) return null;
    const row = KIND_YIELD[p.key];
    const turael = p.by === 'Turael';
    const average = turael
        ? TURAEL_TASK.xp / TURAEL_TASK.ticks
        : REFERENCE_XP_PER_TICK[p.prayerDone ? 'prayerDone' : 'bones'];
    const kills = p.total ?? 60;
    const expected = row ? (kills * row.xp) / (row.overhead + kills * row.ticks) : average;
    /** Ticks the plan would have fought by now, and what they would have brought. */
    const fought = Math.max(0, p.ticks - TASK_WAY_TICKS - (row?.overhead ?? 0));
    const due = fought * (row ? row.xp / row.ticks : average);
    const early = fought < JUDGED_AFTER_TICKS;
    return {
        unit: 'Slayer XP a tick',
        real: p.xp / p.ticks,
        expected,
        basis: row ? 'planned for this monster' : turael ? 'usual for a Turael task' : 'planned over all tasks',
        ...(row && { note: `${average.toFixed(1)} ${turael ? "over Turael's tasks" : 'over all tasks'}` }),
        // Known from the first tick: it is the plan that is judged, not the bot.
        ...(expected < SLOW_SHARE * average && { poor: { average } }),
        slow: !early && p.xp < SLOW_SHARE * due,
        behind: !early && p.xp < BEHIND_SHARE * due,
        early,
    };
}

/** So many times the best run's ticks, and at least so many more, are late. */
export const LATE_SHARE = 1.25;
export const LATE_TICKS = 200;

/** A leg's ticks against the best run's, which are for all of it: nothing to say until they are used up. */
export const legPace = (ticks: number, best: number | null): NowPace => ({
    unit: 'ticks on this part so far',
    real: ticks,
    expected: best,
    basis: 'in all in the best run',
    slow: best !== null && ticks > best * LATE_SHARE && ticks > best + LATE_TICKS,
    behind: best !== null && ticks > best,
    early: false,
    lessIsBetter: true,
});
