// From Ardougne to Port Sarim by the two ships over Karamja (plans/lib/sail.ts).
import type { Phase, PlanView } from '@conductor/lib/plan';
import { at, flee, talkTo } from '@conductor/plans/lib/phases';
import { deck, deckAt, FAILS, inArdougne, MUSA, off, officer, onIsland } from '@conductor/plans/lib/sail';
import { px } from '@conductor/plans/lib/view';

/** Off the decks of the way east, also for a plan that sails west and is begun again on one. */
export const offEastDecks = (when: (v: PlanView) => boolean): Phase[] => [
    off('off-at-brimhaven', 2774, 3234, v => when(v) && deckAt(2766, 2784, 3224, 3240)(v)),
    off('off-at-sarim', 3031, 3217, v => when(v) && deckAt(3024, 3040, 3210, 3224)(v)),
];

/** From Ardougne to Port Sarim's quay while `when` holds. */
export const sailEast = (when: (v: PlanView) => boolean): Phase[] => [
    ...offEastDecks(when),
    flee('cross-karamja-east', MUSA, v => when(v) && onIsland(v) && !deck(v) && px(v) <= MUSA.x - 8, FAILS, {
        tolerance: 4,
    }),
    // Upstairs in Ardougne castle, where the Paladins are, is no deck.
    flee(
        'down-to-harbour',
        { x: 2679, z: 3275, level: 0 },
        v => when(v) && inArdougne(v) && deck(v) && px(v) < 2670,
        FAILS,
        { tolerance: 3 },
    ),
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
