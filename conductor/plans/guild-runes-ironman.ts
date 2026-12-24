// The fresh Iron Man's Magic Guild visit after the yews: natures for superheating and high-alching, and the runes of the
// goutweed loop and the potion trips (which take no Air: the worn staff stands in). Law is topped to GUILD_LAWS, which is also a
// share of what the Slayer block and Runecraft cast (plans/lib/ironman.ts). The Slayer block's other runes are bought by
// slayer-supplies.
import type { PlanView } from '@conductor/lib/plan';
import { guildRunes, runesShort } from '@conductor/plans/lib/guild-runes';
import { GUILD_LAWS, naturesWanted, SPARE_NATURES } from '@conductor/plans/lib/ironman';

/** The law trips that make what Herblore and Slayer cast: about 9 of them, 6 Air each, and ten body trips of 3. */
const EARLY_AIR = 100;

/** Law and Fire first: part 7's teleports, which nothing else buys, while the loop goes on with fewer natures. */
export const FIRST_VISIT = {
    'Law rune': () => GUILD_LAWS,
    'Fire rune': () => 130,
    'Water rune': () => 300,
    // of the Slayer block's, whose visit buys these fewer: own-laws casts them before it
    'Air rune': () => EARLY_AIR,
    'Nature rune': naturesWanted,
};

/** What the visit may not come away without: part 7's teleports, which nothing else buys. */
export const FIRST_VISIT_MUST = { 'Law rune': FIRST_VISIT['Law rune'], 'Fire rune': FIRST_VISIT['Fire rune'] };

/**
 * What may be missing of each: the walks after the early visit (plans/guild-runes-early.ts) cast a few, and nobody goes back for
 * those. The Water is far over what the potion trips cast, and Slayer's own visit buys the Air.
 */
export const FIRST_VISIT_SLACK: Record<keyof typeof FIRST_VISIT, number> = {
    'Law rune': 20,
    'Fire rune': 30,
    'Water rune': 60,
    'Air rune': EARLY_AIR,
    'Nature rune': SPARE_NATURES,
};
export const firstVisitMade = (v: PlanView) =>
    runesShort(v, FIRST_VISIT).every(r => r.count <= FIRST_VISIT_SLACK[r.item as keyof typeof FIRST_VISIT]);

export default guildRunes(
    'guild-runes-ironman',
    'Law, Fire, Water and Nature runes at the Magic Guild store: what the Iron Man route still needs of each',
    FIRST_VISIT,
);
