// The one rule for a target somebody else got first (a rock, a tree, a drop, a monster, a busy obstacle): it is no
// failure of the bot's, however often it happens. Only a long time with every one lost ends the run. The tasks' windows
// for a walk back to the area (WALK_TO_AREA_SILENT_TICKS) are longer, so the watchdog does not fire first.

/**
 * Ends the reason of a run that found nothing to work on while other players were about: they had it, and it comes back.
 * The task cannot know what its failure costs, so it gives up as soon as its caller wants (a Slayer spot is changed for
 * another). A plan that would end on it tries the phase again for LOST_GIVE_UP_TICKS (lib/plan/rails.ts).
 */
export const OTHERS_THERE = '; other players were there';

interface LostContext {
    readonly memory: object;
    state(): { tick: number };
}

/** How long every target may be lost before the run fails, and the fewest losses: rocks slow to come back lose few. */
export const LOST_GIVE_UP_TICKS = 500;
export const LOST_GIVE_UP_COUNT = 8;

/** By the run's memory, so that a task needs no field for it: the losses in a row, and the ticks of the first and the last. */
const losses = new WeakMap<object, { count: number; sinceTick: number; lastTick: number }>();

/** The tick of the last loss, while nothing was gained since. */
export const lastLoss = (ctx: LostContext): number | undefined => losses.get(ctx.memory)?.lastTick;

/** A target was gained. */
export const gainedOne = (ctx: LostContext): void => void losses.delete(ctx.memory);

/** Counts one loss, beside the task's fail streaks; the failure once it is time to give up, which the step must return. */
export function lostOne(ctx: LostContext, last: string): { fail: string } | undefined {
    const { tick } = ctx.state();
    const l = losses.get(ctx.memory) ?? { count: 0, sinceTick: tick, lastTick: tick };
    l.count++;
    l.lastTick = tick;
    losses.set(ctx.memory, l);
    const ticks = tick - l.sinceTick;
    if (l.count >= LOST_GIVE_UP_COUNT && ticks >= LOST_GIVE_UP_TICKS)
        return { fail: `${l.count} in a row went to others or were gone, over ${ticks} ticks (last: ${last})` };
}
