// Steps that several quests take the same way.
import { type Cond, cont, type If, type Step, task, toCond } from '@conductor/plans/lib/quest-steps';
import { TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import thieving from '@conductor/tasks/thieving';

/**
 * Waits for the next page where a scene closes the dialog between two of them: two phases take turns by the game tick,
 * since one that ends done and is picked again at once ends the plan.
 */
export const betweenPages = (name: string, skip: number, when: Cond[]): Step[] =>
    [0, 1].map(parity =>
        cont(`${name}-${parity}`, [...when, v => Math.floor(v.state.tick / 4) % 2 === parity], { skip }),
    );

/** Coins from the Men around `[x, z, radius]`, until there are `enough`. */
export const coinsFromMen = (
    name: string,
    [x, z, radius]: readonly [number, number, number],
    when: If,
    enough: If,
): Step =>
    task(name, thieving, { npc: 'Man', area: { x, z, radius }, food: TUTORIAL_FOOD }, when, { until: toCond(enough) });
