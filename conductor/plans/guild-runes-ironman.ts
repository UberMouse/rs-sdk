// The fresh Iron Man's Magic Guild visit after the yews: natures for superheating and high-alching, and the runes of the
// goutweed loop and the potion trips (which take no Air: the worn staff stands in). Law is topped to GUILD_LAWS, which is also a
// share of what the Slayer block and Runecraft cast (plans/lib/ironman.ts). The Slayer block's other runes are bought by
// slayer-supplies.
import type { PlanView } from '@conductor/lib/plan';
import { guildRunes, runesShort } from '@conductor/plans/lib/guild-runes';
import { GUILD_LAWS, naturesWanted } from '@conductor/plans/lib/ironman';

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

/** Nobody goes back for the Air runes: Slayer's own visit buys what is missing of them. */
export const firstVisitMade = (v: PlanView) =>
    runesShort(v, FIRST_VISIT).every(r => r.count === 0 || r.item === 'Air rune');

export default guildRunes(
    'guild-runes-ironman',
    'Law, Fire, Water and Nature runes at the Magic Guild store: what the Iron Man route still needs of each',
    FIRST_VISIT,
);
