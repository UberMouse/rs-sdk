// The food a Slayer fight is left at, as plain numbers: the plan's rules (rules.ts) and the plan viewer's "right now" panel
// (lib/now/slayer.ts) take it from here, so the page never shows another floor than the one the bot keeps.

/** Fish a flicked fight at a spot with no way out to guard leaves with at least (the protection stops the hits of its kind, not a stray other style). */
export const FLICK_MIN_FOOD = 4;
/** The Hitpoints a bot is hale at, as a share, and the fish such a one fights on with: more to spare than with `FLICK_MIN_FOOD` at the eat line. */
export const HALE_HP_SHARE = 0.75;
export const HALE_FOOD = 2;

/**
 * What a poison takes on a walk to a master or a far bank: seven of its hardest hits (`POISON_MAX_HIT`, lib/poison.ts). The walk from the Cave crawlers to Zanaris's bank
 * took 168 ticks and 44 Hitpoints; the bot had 52 and four Trout, and came there with 38 and none (UberBot3, 2026-12-25).
 */
export const POISON_WALK_HP = 7 * 8;
/** The share of its Hitpoints a poisoned bot is to have left after such a walk. */
export const POISON_WALK_LEFT = 0.5;
/** Under this share of its Hitpoints a bot at a bank with food in it eats up to `BANK_HP_SHARE` before it goes on; a poisoned one under `HALE_HP_SHARE`. */
export const BANK_HURT_SHARE = 0.6;
export const BANK_HP_SHARE = 0.85;

/** What each of the fish the spots' `min` was measured with heals: Swordfish. */
export const RESERVE_BITE = 14;
/** The HP the way out of a `swarm` spot is eaten for, whatever the food. */
export const reserveHp = (min: number): number => (min - 1) * RESERVE_BITE;
/** The food such a fight goes on with, all of it healing `bite`: after one more is eaten the way out's is still there. */
export const reserveFood = (min: number, bite: number): number => Math.ceil(reserveHp(min) / bite) + 1;

/** `min` is the spot's own (`SlayerSpot.food`), which a flicked fight halves; `reserve`: it is eaten on the way out, flicked or not. */
export const fightFood = (min: number, o: { reserve: boolean; flicked: boolean }): number =>
    o.flicked && !o.reserve ? Math.max(FLICK_MIN_FOOD, Math.ceil(min / 2)) : min;
