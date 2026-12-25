// Food where the bank has none: kebabs, which the seller at Al Kharid never runs out of, with coins from the bank or the nearest Man.
import { KEBAB } from '@conductor/lib/food';
import { phase, type Phase, type PlanView } from '@conductor/lib/plan';
import { nearestMan } from '@conductor/plans/leg-coins';
import { TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import { topUp } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';
import kebabs from '@conductor/tasks/kebabs';
import thieving from '@conductor/tasks/thieving';

/** Taken from a bank that has them. */
const PURSE = 100;
/** The toll gate both ways. */
const TOLLS = 20;
const inAlKharid = (v: PlanView) => v.x >= 3268 && v.z >= 3120 && v.z <= 3230;

/** `count` kebabs held while `due`; a pack begun is filled, as the coins were counted for it, while `filling`. */
export const kebabRun = (
    count: (v: PlanView) => number,
    due: (v: PlanView) => boolean,
    filling: (v: PlanView) => boolean,
): Phase[] => {
    /** What the kebabs still to buy and the gate cost. */
    const purse = (v: PlanView) => Math.max(0, count(v) - v.inv(KEBAB)) + (inAlKharid(v) ? TOLLS / 2 : TOLLS);
    return [
        phase(
            kebabs,
            {},
            {
                name: 'food-kebabs',
                when: v => (due(v) || (filling(v) && inAlKharid(v) && v.inv(KEBAB) < count(v))) && v.coins >= purse(v),
                until: v => v.inv(KEBAB) >= count(v),
                onFail: 'retry',
                maxFails: 5,
            },
        ),
        phase(
            bank,
            { withdraw: [topUp('Coins', PURSE)] },
            {
                name: 'food-purse',
                when: v => due(v) && v.coins < purse(v) && v.coins + (v.bank('Coins') ?? 0) >= purse(v),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(thieving, v => ({ npc: 'Man', area: { ...nearestMan(v), level: 0 }, food: TUTORIAL_FOOD }), {
            name: 'food-coins',
            when: due,
            until: v => v.coins >= purse(v),
            onFail: 'retry',
            maxFails: 5,
        }),
    ];
};
