// The two ships between Port Sarim and Ardougne over Karamja, 30 coins each. About as long as the way round on foot (430 ticks
// from Lumbridge played by a scout at combat level 3, 423 on foot by the walk planner), without the wolves of White Wolf Mountain.
import type { Phase, PlanView } from '@conductor/lib/plan';
import { F, locOp, tile } from '@conductor/plans/lib/phases';
import { byRimmington, px } from '@conductor/plans/lib/view';

/** What both ships cost. */
export const FARES = 60;
/** What the Knight's Sword's errands take: the ships there, back once more for pie dishes, and home, and the shops on the way. */
export const TRIP_PURSE = 4 * FARES + 400;
export const KARAMJA_WEST = { x: 2772, z: 3228 };
export const MUSA = { x: 2954, z: 3147 };
/** West of here on Karamja the bot is at Brimhaven, whose customs officer sails to Ardougne. */
export const MID_ISLAND = 2800;
const ARDOUGNE_EAST = 2740;
const MAINLAND_WEST = 2975;
export const FAILS = F(3);
export const officer = { choices: ['Can I journey', 'Search away', '^Ok'], travels: true };

export const deck = (v: PlanView) => v.floor === 1;
export const inArdougne = (v: PlanView) => px(v) < ARDOUGNE_EAST && v.z > 3200;
/** The mainland between Ardougne and Yanille, upstairs in the Magic Guild too: the loop's rocks, bank, anvil and shops. */
export const inYanilleLand = (v: PlanView) => px(v) > 2400 && px(v) < ARDOUGNE_EAST && v.z > 2950 && v.z <= 3200;
/** East of the water: Port Sarim, Falador, Lumbridge, and Rimmington and the Falador furnace, which lie north of Karamja. */
export const inEast = (v: PlanView) => px(v) > MAINLAND_WEST || byRimmington(v);
/** Karamja with the quay of Brimhaven, which view.ts's onKaramja leaves out (z 3228). */
export const onIsland = (v: PlanView) =>
    px(v) >= ARDOUGNE_EAST && px(v) <= MAINLAND_WEST && v.z >= 2870 && v.z < 3250 && !byRimmington(v);
/** On one of the ships' decks after a sailing, each by the harbour it lies in. */
export const deckAt = (x1: number, x2: number, z1: number, z2: number) => (v: PlanView) =>
    deck(v) && px(v) >= x1 && px(v) <= x2 && v.z >= z1 && v.z <= z2;
export const off = (name: string, x: number, z: number, on: (v: PlanView) => boolean) =>
    locOp(name, '^Gangplank$', 'Cross', undefined, on, FAILS, { tile: tile(x, z, 1) });

/** Off the decks of the way west, also for a plan that sails east and is begun again on one. */
export const offWestDecks = (when: (v: PlanView) => boolean): Phase[] => [
    off('off-at-musa', 2956, 3144, v => when(v) && deckAt(2950, 2964, 3138, 3150)(v)),
    off('off-at-ardougne', 2683, 3269, v => when(v) && deckAt(2676, 2690, 3260, 3280)(v)),
];

/** Off the decks of the way east, also for a plan that sails west and is begun again on one. */
export const offEastDecks = (when: (v: PlanView) => boolean): Phase[] => [
    off('off-at-brimhaven', 2774, 3234, v => when(v) && deckAt(2766, 2784, 3224, 3240)(v)),
    off('off-at-sarim', 3031, 3217, v => when(v) && deckAt(3024, 3040, 3210, 3224)(v)),
];
