// The fresh Iron Man's first Magic Guild visit, right after Magic 66: the runes the quest legs' walks teleport with
// (lib/teleport-kit.ts; every Camelot, Varrock, Lumbridge and Falador cast of those legs: their replays cast 23 times,
// with under 80 Air runes).
// No Law rune is sold anywhere the account can get to before Magic 66. A store others have bought from gives what it has.
import type { PlanView } from '@conductor/lib/plan';
import { isInWilderness } from '@conductor/lib/wilderness';
import { owedCoins } from '@conductor/lib/purse';
import { guildRunes, RUNE_COST } from '@conductor/plans/lib/guild-runes';
import { owned } from '@conductor/plans/lib/ironman';
import { begun } from '@conductor/plans/lib/view';

/** The errand both visits are, part 2's and part 4's late one: once the runes are cast, a restart does not go for more. */
/** The Law runes part 2's leg waits at an emptied shelf for. */
export const QUEST_LAWS = 34;
export const TELEPORT_ERRAND = 'teleport-runes';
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
/** No visit now, whatever is held. The Guild's door asks for Magic 66: until then every walk is on foot. */
export const pastTeleportVisit = (v: PlanView) => v.level('Magic') < 66 || tooLate(v) || onCourse(v) || midQuest(v);
/**
 * No coins for one Law rune at a full shelf, pack and bank together, with those the later legs need left alone: the plan
 * banks these first (guild-runes.ts), and would stand in the store with nothing.
 */
export const lawTooDear = (v: PlanView) => owedCoins(v, RUNE_COST['Law rune']) > 0;
/** Nothing to buy now. */
export const teleportRunesDone = (v: PlanView) => owned(v, 'Law rune') > 0 || pastTeleportVisit(v);
export default guildRunes(
    'guild-runes-teleport',
    'Law and elemental runes at the Magic Guild store for the teleports of the quest legs, taking what it has if short',
    TELEPORT_VISIT,
);
