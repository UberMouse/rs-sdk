// The melee weapon the Iron Man route fights with from part 5 on: a Dragon dagger with its special attack, about 3% slower
// than the Dragon longsword it stands in for and 70,000 coins cheaper, about 5,800 ticks of pickpocketing (conductor/tools/damage.ts).
// An account that owns the longsword goes on with it.
import type { PlanView } from './plan';

/** Best first; all wield at Attack 60 after Lost City and have a special the combat task's `special` uses. */
export const DRAGON_WEAPONS = ['Dragon longsword', 'Dragon dagger(p)', 'Dragon dagger'] as const;
/** Matches each of them, for a plan's needs and kit. */
export const DRAGON_WEAPON = /^dragon (longsword|dagger(\(p\))?)$/i;
/** The same as the pattern string the bank and items tasks take. */
export const DRAGON_WEAPON_PATTERN = DRAGON_WEAPON.source;

/** `optionalItems` for a phase that takes or wields whichever is owned: `assumed-items` reads the pattern as a name. */
export const ANY_DRAGON_WEAPON = [DRAGON_WEAPON_PATTERN.replace(/^\^|\$$/g, '')];

/** The one held or worn, else the one banked; undefined when none is known. */
export const dragonWeapon = (v: PlanView): string | undefined =>
    DRAGON_WEAPONS.find(w => v.held(w) > 0) ?? DRAGON_WEAPONS.find(w => (v.bank(w) ?? 0) > 0);
/** Withdraws the best one banked, one in all. */
export const takeDragonWeapon = () =>
    DRAGON_WEAPONS.map(item => ({ item, count: 1, upTo: true, fillTo: { items: [...DRAGON_WEAPONS], count: 1 } }));
