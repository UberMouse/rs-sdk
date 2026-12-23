// The fresh Iron Man's first Magic Guild visit, right after Magic 66: the runes the quest legs' walks teleport with
// (lib/teleport-kit.ts; every Camelot, Varrock, Lumbridge and Falador cast of those legs: their replays cast 23 times,
// with under 80 Air runes).
// No Law rune is sold anywhere the account can get to before Magic 66. A store others have bought from gives what it has.
import type { PlanView } from '@conductor/lib/plan';
import { isInWilderness } from '@conductor/lib/wilderness';
import { guildRunes, runesCost } from '@conductor/plans/lib/guild-runes';
import { owned } from '@conductor/plans/lib/ironman';
import { begun } from '@conductor/plans/lib/view';

export const TELEPORT_VISIT = {
    'Law rune': () => 50,
    'Air rune': () => 150,
    'Water rune': () => 40,
    'Earth rune': () => 20,
    'Fire rune': () => 20,
};

/** The quests of parts 3 and 4 before Merlin's Crystal: a restart in the middle of one does not walk back for runes. */
const QUESTS = ['runemysteries', 'priestperil', 'druid', 'junglepotion', 'squire', 'elemental_workshop'];
const midQuest = (v: PlanView) => QUESTS.some(q => begun(v, q) && !v.questDone(q));
/**
 * The visit pays no more: Merlin's Crystal and Holy Grail are where the casts save most (some 1,070 ticks, retro-24), and
 * yew-kit, before the logs and arrows, buys Law runes of its own.
 */
const tooLate = (v: PlanView) => begun(v, 'arthur') || v.level('Firemaking') > 1 || v.level('Fletching') > 1;
/** On the Agility course, or in the Wilderness round it. */
const onCourse = (v: PlanView) =>
    (v.level('Agility') > 1 && v.level('Agility') < 99) || isInWilderness(v.floor, v.x, v.z);
/** Nothing to buy now. The Guild's door asks for Magic 66: until then every walk is on foot. */
export const teleportRunesDone = (v: PlanView) =>
    owned(v, 'Law rune') > 0 || v.level('Magic') < 66 || tooLate(v) || onCourse(v) || midQuest(v);
/**
 * Coins for them when Magic 66 came late, at a full shelf's price: of a dear one it takes fewer, as stealing the
 * 17,000 that emptied shelves ask would cost what the casts save. Stated by the leg that gets Magic 66, too: until then
 * the visit itself counts as done.
 */
export const teleportRunesCoins = (v: PlanView) => (tooLate(v) ? 0 : runesCost(v, TELEPORT_VISIT));

export default guildRunes(
    'guild-runes-teleport',
    'Law and elemental runes at the Magic Guild store for the teleports of the quest legs, taking what it has if short',
    TELEPORT_VISIT,
);
