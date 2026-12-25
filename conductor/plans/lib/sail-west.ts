// From Port Sarim to Ardougne by the two ships over Karamja (plans/lib/sail.ts).
import type { Phase, PlanView } from '@conductor/lib/plan';
import { at, flee, talkTo } from '@conductor/plans/lib/phases';
import {
    deck,
    FAILS,
    inEast,
    KARAMJA_WEST,
    MID_ISLAND,
    officer,
    offWestDecks,
    onIsland,
} from '@conductor/plans/lib/sail';
import { px } from '@conductor/plans/lib/view';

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
