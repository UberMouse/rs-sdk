// Bread from the East Ardougne market: the Baker sells it (12 gp, one loaf back in 100 ticks), and where others emptied his
// shelf it is stolen from the stall beside him, as knights-99 steals its food. In that order only: once robbed he sets the
// guards on the thief who asks him (v.robbed), so after a theft the rest is stolen too, also by the next process.
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    atStall,
    EAST_OF_STALL,
    LOOTED,
    MAX_LOSSES,
    STALL,
    stallFull,
    underAttack,
} from '@conductor/plans/lib/stall-food';
import { BREAD, STALL_FOOD } from '@conductor/plans/lib/named';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';

/** What the stall gives besides Bread. */
const OTHER_LOOT = STALL_FOOD.filter(i => i !== BREAD);
const LOAF_GP = 12;

/** Brings the Bread held to `count`, while `when` holds. */
export function breadToHold(count: number, when: (v: PlanView) => boolean) {
    const short = (v: PlanView) => v.inv(BREAD) < count && when(v);
    const steals = (v: PlanView) =>
        short(v) &&
        v.level('Thieving') >= 5 &&
        (v.robbed('Baker') || v.count('no-bread') > 0 || v.coins < LOAF_GP * count);
    return [
        phase(items, v => ({ drop: OTHER_LOOT.filter(i => v.inv(i) > 0).map(i => ({ item: i, count: v.inv(i) })) }), {
            name: 'drop-cakes',
            when: v => steals(v) && v.free === 0 && OTHER_LOOT.some(i => v.inv(i) > 0),
        }),
        phase(
            travel,
            { to: { x: EAST_OF_STALL.x, z: EAST_OF_STALL.z, level: 0 }, tolerance: EAST_OF_STALL.radius, flee: true },
            { name: 'to-stall', when: v => steals(v) && !atStall(v) },
        ),
        // As plans/lib/stall-food.ts steals: a theft another thief won is a loss tried again, not a run that did nothing.
        phase(
            interact,
            {
                target: 'loc',
                name: "^Baker's stall$",
                option: '^Steal',
                tile: STALL,
                escape: true,
                waitTicks: 4,
                expect: LOOTED,
            },
            {
                name: 'steal-bread',
                when: v => steals(v) && stallFull(v) && !underAttack(v),
                onFail: 'retry',
                maxFails: MAX_LOSSES,
            },
        ),
        // Under attack it is refused, and the plan leaves the fight.
        phase(
            wait,
            { ticks: 100, orFail: true },
            {
                name: 'stall-refill',
                when: steals,
                until: v => stallFull(v) && !underAttack(v),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        phase(
            shop,
            v => ({
                npc: 'Baker',
                at: { x: 2656, z: 3314, level: 0 },
                buy: [{ item: BREAD, count: count - v.inv(BREAD), minCount: 1 }],
            }),
            {
                name: 'buy-bread',
                when: v => short(v) && !v.robbed('Baker') && !steals(v),
                obtains: [BREAD],
                onFail: 'continue',
                counts: r => (r.status === 'failed' ? ['no-bread'] : []),
            },
        ),
    ];
}
