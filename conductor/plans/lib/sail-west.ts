// From Port Sarim to Ardougne by the two ships over Karamja (plans/lib/sail.ts).
import type { Phase, PlanView } from '@conductor/lib/plan';
import { at, flee, talkTo } from '@conductor/plans/lib/phases';
import {
    deck,
    deckAt,
    FAILS,
    inEast,
    KARAMJA_WEST,
    MID_ISLAND,
    off,
    officer,
    onIsland,
} from '@conductor/plans/lib/sail';
import { px } from '@conductor/plans/lib/view';

/** Off the decks of the way west, also for a plan that sails east and is begun again on one. */
export const offWestDecks = (when: (v: PlanView) => boolean): Phase[] => [
    off('off-at-musa', 2956, 3144, v => when(v) && deckAt(2950, 2964, 3138, 3150)(v)),
    off('off-at-ardougne', 2683, 3269, v => when(v) && deckAt(2676, 2690, 3260, 3280)(v)),
];

/** From the mainland's east to Ardougne's quay while `when` holds. */
export const sailWest = (when: (v: PlanView) => boolean): Phase[] => [
    ...offWestDecks(when),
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
