// Whether the Magic Guild's Nature runes carry a fresh account's Magic to 99: the count read at the counter (kept in
// runs/<bot>/shelves.json by lib/shelf-memory.ts) with what is owned, against what the way there takes. Nobody waits for it:
// short of it Magic is left and Smithing goes on alone, which wins with any shelf.
import type { PlanView } from '@conductor/lib/plan';
import { MAX_XP } from '@conductor/lib/xp';
import { owned, xpOf } from '@conductor/plans/lib/ironman';

export const NATURE = 'Nature rune';
/** The title the Magic Store owner's shop opens under. */
export const GUILD_TITLE = 'Magic Guild Store';
/** Magic XP a Nature rune gives in a load of the loop: 25 ores heated at 1,325 and 5 platebodies alched at 1,625. */
const XP_A_NATURE = 1375;
/** Runes over the count, for the first loads, forged below Smithing 33 or cut short. */
const SPARE = 25;

/** Nature runes Magic 99 still takes. */
export const naturesForMagic = (v: PlanView): number => {
    const xp = MAX_XP - xpOf(v, 'Magic');
    return v.level('Magic') >= 99 ? 0 : Math.ceil(xp / XP_A_NATURE) + SPARE;
};
/** What the shelf held when last seen; undefined until it has been. */
export const onShelf = (v: PlanView): number | undefined => v.shelf(GUILD_TITLE, NATURE)?.count;
/** The shelf has been seen, and with what is owned it does not reach. */
export const shortShelf = (v: PlanView): boolean => {
    const count = onShelf(v);
    return count !== undefined && owned(v, NATURE) + count < naturesForMagic(v);
};
