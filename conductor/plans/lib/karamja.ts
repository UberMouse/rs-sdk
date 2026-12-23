// The way home from Karamja by the Musa Point ferry, for a bot that may not hold the fare: the island's bank is none, so
// the coins come from the Man beside the quay.
import { type PlanView, phase } from '@conductor/lib/plan';
import { at, locOp, talkTo, tile } from '@conductor/plans/lib/phases';
import { TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import { FARE, onKaramja, px } from '@conductor/plans/lib/view';
import thieving from '@conductor/tasks/thieving';

/** Earns the fare when it is short, sails and leaves the ship, while `when` holds. Its phases: fare, ferry, cross. */
export const fareHome = (when: (v: PlanView) => boolean) => [
    locOp(
        'cross',
        '^Gangplank$',
        'Cross',
        at(3031, 3217, 2, 1),
        v => when(v) && v.floor === 1 && px(v) > 3000 && px(v) < 3060 && v.z < 3230,
        undefined,
        { tile: tile(3031, 3217, 1) },
    ),
    phase(
        thieving,
        { npc: 'Man', area: { x: 2948, z: 3146, radius: 11 }, food: TUTORIAL_FOOD },
        {
            name: 'fare',
            when: v => when(v) && onKaramja(v) && v.coins < FARE,
            until: v => v.coins >= FARE,
            onFail: 'retry',
            maxFails: 5,
            obtains: ['Coins'],
        },
    ),
    talkTo(
        'ferry',
        { npc: '^Customs officer$', at: at(2954, 3147, 2) },
        v => when(v) && onKaramja(v) && v.coins >= FARE,
        undefined,
        { choices: ['Can I journey', 'Search away', '^Ok'], travels: true },
    ),
];
