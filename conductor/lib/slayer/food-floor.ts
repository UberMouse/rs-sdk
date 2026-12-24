// The food a Slayer fight is left at, as plain numbers: the plan's rules (rules.ts) and the plan viewer's "right now" panel
// (lib/now/slayer.ts) take it from here, so the page never shows another floor than the one the bot keeps.

/** Fish a flicked fight at a spot with no way out to guard leaves with at least (the protection stops the hits of its kind, not a stray other style). */
export const FLICK_MIN_FOOD = 4;
/** The Hitpoints a bot is hale at, as a share, and the fish such a one fights on with: more to spare than with `FLICK_MIN_FOOD` at the eat line. */
export const HALE_HP_SHARE = 0.75;
export const HALE_FOOD = 2;

/** `min` is the spot's own (`SlayerSpot.food`), which a flicked fight halves; `reserve`: it is eaten on the way out, flicked or not. */
export const fightFood = (min: number, o: { reserve: boolean; flicked: boolean }): number =>
    o.flicked && !o.reserve ? Math.max(FLICK_MIN_FOOD, Math.ceil(min / 2)) : min;
