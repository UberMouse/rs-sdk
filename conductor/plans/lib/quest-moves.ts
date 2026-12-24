// Steps that several quests take the same way.
import { phase } from '@conductor/lib/plan';
import { F } from '@conductor/plans/lib/phases';
import { praying } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    type Cond,
    cont,
    type If,
    not,
    type O,
    raw,
    staged,
    type Step,
    task,
    toCond,
} from '@conductor/plans/lib/quest-steps';
import eat from '@conductor/tasks/eat';
import prayerTask from '@conductor/tasks/prayer';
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

/** Switches `prayer` on where `when` holds and it is off. The next step starts under it (`handOver`). */
export const prayOn = (name: string, prayer: string, when: If = [], o?: O): Step =>
    task(name, prayerTask, { on: [prayer], handOver: true }, all(when, not(praying(prayer))), o);
/** Switches `prayers` off where `when` holds and one of them is on. */
export const prayOff = (name: string, prayers: string[], when: If = [], o?: O): Step =>
    task(name, prayerTask, { off: prayers }, all(when, any(...prayers.map(praying))), o);

/** Eats `food`, the first kind held, to `to` Hitpoints where `when` holds and there are fewer than `below`. */
export const eatUp = (name: string, food: readonly string[], below: number, to: number, when: If): Step =>
    raw(c =>
        phase(eat, v => ({ food: food.find(f => v.inv(f) > 0)!, to: Math.min(1, to / v.hp.max) }), {
            name,
            when: staged(c, toCond(when), v => v.hp.current < Math.min(below, v.hp.max), any(...food)),
            ...F(3),
        }),
    );
