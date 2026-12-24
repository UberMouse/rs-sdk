// Whether the Magic Guild's Nature runes carry a fresh account's Magic to 99: the count read at the counter (kept in
// runs/<bot>/shelves.json by lib/shelf-memory.ts) with what is owned, against what the way there takes. Nobody waits for it:
// short of it Magic is left and Smithing goes on alone, which wins with any shelf.
import type { PlanView } from '@conductor/lib/plan';
import { MAX_XP } from '@conductor/lib/xp';
import { owned, runePrice, xpOf } from '@conductor/plans/lib/ironman';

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
/** The shelf full, and a rune's base price. */
const FULL = 1000;
const BASE = 20;
/** A load of the loop: its runes, and what its five platebodies are alched for. */
const LOAD = 30;
const LOAD_COINS = 1_680;
/** Nature runes `coins` pay for from the shelf as last seen, up to `most`. */
export const naturesFor = (v: PlanView, coins: number, most: number): number => {
    const gone = FULL - Math.min(FULL, onShelf(v) ?? FULL);
    let n = 0;
    for (let left = coins; n < most && left >= runePrice(BASE, gone + n); n++) left -= runePrice(BASE, gone + n);
    return n;
};
/** The purse the Knights are left with at the least. */
export const LEAST_COINS = 5_000;

/** What the shelf held when last seen; undefined until it has been. */
export const onShelf = (v: PlanView): number | undefined => v.shelf(GUILD_TITLE, NATURE)?.count;
/** The shelf has been seen, and with what is owned it does not reach. */
export const shortShelf = (v: PlanView): boolean => {
    const count = onShelf(v);
    return count !== undefined && owned(v, NATURE) + count < naturesForMagic(v);
};
/**
 * Coins to hold for the runes to Magic 99: what they cost from the shelf as it was seen, dearer with each one bought, less
 * what the platebodies of the loads bring. Those of the last two come too late, and a tenth is for what others buy meanwhile.
 */
export const natureCoins = (v: PlanView): number => {
    const runes = Math.max(0, naturesForMagic(v) - owned(v, NATURE));
    const gone = FULL - Math.min(FULL, onShelf(v) ?? FULL);
    let cost = 0;
    for (let i = 0; i < runes; i++) cost += runePrice(BASE, gone + i);
    const loads = Math.max(0, Math.floor(runes / LOAD) - 2);
    return Math.max(LEAST_COINS, Math.ceil(cost * 1.1 - loads * LOAD_COINS));
};
