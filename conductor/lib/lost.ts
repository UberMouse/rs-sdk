// The one rule for a target somebody else got first (a rock, a tree, a drop, a monster, a busy obstacle): it is no
// failure of the bot's, however often it happens. Only a long time with every one lost ends the run. The tasks' windows
// for a walk back to the area (WALK_TO_AREA_SILENT_TICKS) are longer, so the watchdog does not fire first.

interface LostContext {
    readonly memory: object;
    state(): { tick: number };
}

/** How long every target may be lost before the run fails, and the fewest losses: rocks slow to come back lose few. */
export const LOST_GIVE_UP_TICKS = 500;
export const LOST_GIVE_UP_COUNT = 8;

/** By the run's memory, so that a task needs no field for it: the losses in a row, and the tick of the first. */
const losses = new WeakMap<object, { count: number; sinceTick: number }>();

/** Losses since the last target gained. */
export const lostInARow = (ctx: LostContext): number => losses.get(ctx.memory)?.count ?? 0;

/** A target was gained. */
export const gainedOne = (ctx: LostContext): void => void losses.delete(ctx.memory);

/** Counts one loss, beside the task's fail streaks; the failure once it is time to give up, which the step must return. */
export function lostOne(ctx: LostContext, last: string): { fail: string } | undefined {
    const { tick } = ctx.state();
    const l = losses.get(ctx.memory) ?? { count: 0, sinceTick: tick };
    l.count++;
    losses.set(ctx.memory, l);
    const ticks = tick - l.sinceTick;
    if (l.count >= LOST_GIVE_UP_COUNT && ticks >= LOST_GIVE_UP_TICKS)
        return { fail: `${l.count} in a row went to others or were gone, over ${ticks} ticks (last: ${last})` };
}
