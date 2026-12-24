// The way home from Karamja by the Musa Point ferry, for a bot that may not hold the fare: the island's bank is none, so
// the coins come from the Man beside the quay.
import { CUSTOMS_ANSWERS } from '@conductor/lib/customs';
import { foodHeal } from '@conductor/lib/food';
import { exact } from '@conductor/lib/intents';
import { type PlanView, phase } from '@conductor/lib/plan';
import { exactName } from '@conductor/lib/util';
import { at, locOp, talkTo, tile } from '@conductor/plans/lib/phases';
import { TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import { FARE, onKaramja, px } from '@conductor/plans/lib/view';
import items from '@conductor/tasks/items';
import thieving from '@conductor/tasks/thieving';

/** The food in the pack that heals least. */
const leastBite = (v: PlanView) =>
    v.state.inventory.filter(i => foodHeal(i.name) > 0).toSorted((a, b) => foodHeal(a.name) - foodHeal(b.name))[0]
        ?.name;
const PLAIN = exact(
    [
        'Logs',
        'Oak logs',
        'Willow logs',
        'Maple logs',
        'Yew logs',
        'Magic logs',
        'Raw shrimps',
        'Raw sardine',
        'Raw herring',
        'Raw anchovies',
        'Raw mackerel',
        'Raw trout',
        'Raw cod',
        'Raw pike',
        'Raw salmon',
        'Raw tuna',
        'Raw lobster',
        'Raw bass',
        'Raw swordfish',
        'Raw shark',
        'Clay',
        'Copper ore',
        'Tin ore',
        'Iron ore',
        'Silver ore',
        'Coal',
        'Gold ore',
        'Mithril ore',
        'Adamantite ore',
        'Runite ore',
        'Bronze bar',
        'Iron bar',
        'Silver bar',
        'Steel bar',
        'Gold bar',
        'Mithril bar',
        'Adamantite bar',
        'Runite bar',
    ],
    'plain materials, the cheapest kind first: one of several is no loss to a quest or a skill',
);
/** What a full pack gives up for the first coins: its least food, else one of a plain material with a slot each and more left. */
const spare = (v: PlanView) =>
    leastBite(v) ?? PLAIN.find(name => v.state.inventory.filter(i => exactName(name).test(i.name)).length > 1);
/** The first coins need a slot, and the island has no bank. */
const coinless = (v: PlanView) => onKaramja(v) && v.coins === 0 && v.full;

/** The end of a plan with `fareHome` where nothing in the full pack may be given up for the fare. */
export const FARE_DEAD_END = { 'karamja-full': (v: PlanView) => coinless(v) && spare(v) === undefined };

/** Earns the fare when it is short, sails and leaves the ship, while `when` holds. Its phases: fare-room, fare, ferry, cross. */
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
    phase(items, v => ({ drop: [{ item: exactName(spare(v) ?? '').source, count: 1 }] }), {
        name: 'fare-room',
        when: v => when(v) && coinless(v) && spare(v) !== undefined,
        obtains: [],
    }),
    phase(
        thieving,
        { npc: 'Man', area: { x: 2948, z: 3146, radius: 11 }, food: TUTORIAL_FOOD },
        {
            name: 'fare',
            when: v => when(v) && onKaramja(v) && v.coins < FARE && !coinless(v),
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
        { choices: CUSTOMS_ANSWERS, travels: true },
    ),
];
