// Route preps for after the Slayer block: the last kill can leave the bot where no walk starts.
import type { PlanView } from '@conductor/lib/plan';
import type { PrepLeg } from '@conductor/lib/route';
import { byRimmington } from '@conductor/plans/lib/view';
import teleport from '@conductor/tasks/teleport';
import travel from '@conductor/tasks/travel';

/**
 * A walk finds its way from here. Not underground (z over 4000, Zanaris included), Morytania, or Karamja and Brimhaven,
 * where the last Slayer kill can leave the bot.
 */
const canWalkOut = (v: PlanView) =>
    v.z < 4000 && v.x < 3400 && (byRimmington(v) || !(v.x >= 2720 && v.x <= 2970 && v.z < 3250));
/** The Falador Teleport's runes are in the pack, or the worn staff stands in for the Air runes (the Herblore trips'). */
export const canTeleport = (v: PlanView) =>
    v.inv('Law rune') >= 1 && v.inv('Water rune') >= 1 && (v.inv('Air rune') >= 3 || v.worn('Staff of air') > 0);
/** The bot stands where the way out is a cast, and has its runes. */
export const castsOut = (v: PlanView) => !canWalkOut(v) && canTeleport(v);

/** Falador Teleport, else a walk, unless `done` holds or a walk already starts from here. */
export const outOfDungeon = (done: (v: PlanView) => boolean): PrepLeg[] => [
    {
        // With the runes the Slayer block leaves in the pack.
        name: 'teleport-out',
        task: teleport,
        params: { spell: 'falador' },
        until: v => done(v) || !castsOut(v),
        maxTicks: 100,
    },
    {
        // Short of a rune: a walk still finds its way out of an ordinary dungeon.
        name: 'walk-out',
        task: travel,
        params: { to: { x: 2657, z: 3285, level: 0 }, tolerance: 4, flee: true },
        until: v => done(v) || canWalkOut(v),
        maxTicks: 2_000,
    },
];
