// The two ships between Port Sarim and Ardougne over Karamja, 30 coins each. About as long as the way round on foot (430 ticks
// from Lumbridge played by a scout at combat level 3, 423 on foot by the walk planner), without the wolves of White Wolf Mountain.
import type { Phase, PlanView } from '@conductor/lib/plan';
import { at, F, flee, locOp, talkTo, tile } from '@conductor/plans/lib/phases';
import { px } from '@conductor/plans/lib/view';

/** What both ships cost. */
export const FARES = 60;
const KARAMJA_WEST = { x: 2772, z: 3228 };
const MUSA = { x: 2954, z: 3147 };
/** West of here on Karamja the bot is at Brimhaven, whose customs officer sails to Ardougne. */
const MID_ISLAND = 2800;
const ARDOUGNE_EAST = 2740;
const MAINLAND_WEST = 2975;
const FAILS = F(3);
const officer = { choices: ['Can I journey', 'Search away', '^Ok'], travels: true };

const deck = (v: PlanView) => v.floor === 1;
export const inArdougne = (v: PlanView) => px(v) < ARDOUGNE_EAST && v.z > 3200;
/** East of the water: Port Sarim, Falador, Lumbridge. */
export const inEast = (v: PlanView) => px(v) > MAINLAND_WEST;
/** Karamja with the quay of Brimhaven, which view.ts's onKaramja leaves out (z 3228). */
export const onIsland = (v: PlanView) => px(v) >= ARDOUGNE_EAST && px(v) <= MAINLAND_WEST && v.z >= 2870 && v.z < 3250;
/** On one of the ships' decks after a sailing, each by the harbour it lies in. */
const deckAt = (x1: number, x2: number, z1: number, z2: number) => (v: PlanView) =>
    deck(v) && px(v) >= x1 && px(v) <= x2 && v.z >= z1 && v.z <= z2;
const off = (name: string, x: number, z: number, on: (v: PlanView) => boolean) =>
    locOp(name, '^Gangplank$', 'Cross', undefined, on, FAILS, { tile: tile(x, z, 1) });

/** From the mainland's east to Ardougne's quay while `when` holds. */
export const sailWest = (when: (v: PlanView) => boolean): Phase[] => [
    off('off-at-musa', 2956, 3144, v => when(v) && deckAt(2950, 2964, 3138, 3150)(v)),
    off('off-at-ardougne', 2683, 3269, v => when(v) && deckAt(2676, 2690, 3260, 3280)(v)),
    flee('cross-karamja-west', KARAMJA_WEST, v => when(v) && onIsland(v) && !deck(v) && px(v) > MID_ISLAND, FAILS, {
        tolerance: 4,
    }),
    talkTo(
        'sail-ardougne',
        { npc: '^Customs officer$', at: at(KARAMJA_WEST.x, KARAMJA_WEST.z, 3) },
        v => when(v) && onIsland(v) && !deck(v),
        FAILS,
        officer,
    ),
    talkTo(
        'sail-musa',
        { npc: '^Captain Tobias$', at: at(3028, 3216, 3) },
        v => when(v) && inEast(v) && !deck(v),
        FAILS,
        {
            choices: ['Yes please'],
            travels: true,
        },
    ),
];

/** From Ardougne to Port Sarim's quay while `when` holds. */
export const sailEast = (when: (v: PlanView) => boolean): Phase[] => [
    off('off-at-brimhaven', 2774, 3234, v => when(v) && deckAt(2766, 2784, 3224, 3240)(v)),
    off('off-at-sarim', 3031, 3217, v => when(v) && deckAt(3024, 3040, 3210, 3224)(v)),
    flee('cross-karamja-east', MUSA, v => when(v) && onIsland(v) && !deck(v) && px(v) <= MUSA.x - 8, FAILS, {
        tolerance: 4,
    }),
    talkTo(
        'sail-sarim',
        { npc: '^Customs officer$', at: at(MUSA.x, MUSA.z, 2) },
        v => when(v) && onIsland(v) && !deck(v),
        FAILS,
        officer,
    ),
    talkTo(
        'sail-brimhaven',
        { npc: '^Captain Barnaby$', at: at(2679, 3275, 3) },
        v => when(v) && inArdougne(v) && !deck(v),
        FAILS,
        {
            choices: ['Yes please'],
            travels: true,
        },
    ),
];
