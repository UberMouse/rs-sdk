// Steps that several quests take the same way.
import { phase, type PlanView } from '@conductor/lib/plan';
import type { Intent } from '@conductor/lib/intents';
import { bankAt, F } from '@conductor/plans/lib/phases';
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
    wieldBest,
} from '@conductor/plans/lib/quest-steps';
import eat from '@conductor/tasks/eat';
import prayerTask from '@conductor/tasks/prayer';
import { TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import thieving from '@conductor/tasks/thieving';

/** The phases `kitRoom` and `dressUp` add: constants, since the lint reads a literal against every plan importing this module. */
const KIT_ROOM = 'kit-room';
const GEAR = 'gear';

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

/**
 * Banks what the pack holds beside `keep` and gear when a kit has no room: a bank phase that only withdraws takes nothing into
 * a full pack. `short`: the slots the kit still needs.
 */
export const kitRoom = (keep: (v: PlanView) => readonly string[], short: (v: PlanView) => number, when: If): Step => {
    const stays = (v: PlanView) => (i: PlanView['state']['inventory'][number]) =>
        keep(v).includes(i.name) || i.optionsWithIndex.some(o => /^(wear|wield)$/i.test(o.text));
    return raw(c =>
        bankAt(
            KIT_ROOM,
            undefined,
            v => ({ keep: [...new Set(v.state.inventory.filter(stays(v)).map(i => i.name))] }),
            staged(
                c,
                toCond(when),
                v => v.free < short(v),
                v => !v.state.inventory.every(stays(v)),
            ),
            F(2),
        ),
    );
};

/**
 * Weapon and armour again after a death, or after a quest that had the bot undress: a piece neither worn nor held comes from
 * the bank, once one has been open, and one held is put on. For the first of `gear`, the weapon, a bank is looked into anyway.
 * Before the kit, which fills the pack.
 */
export const dressUp = (gear: readonly Intent[], when: If): Step[] => {
    const gone = (v: PlanView) => gear.filter((g, i) => v.held(g) === 0 && (v.bank(g) ?? (i === 0 ? 1 : 0)) > 0);
    return [
        ...gear.map((g, i) => wieldBest(`dress-${i + 1}`, g, when, { skip: 2 })),
        raw(c =>
            bankAt(
                GEAR,
                undefined,
                v => ({ take: gone(v) }),
                staged(c, toCond(when), v => gone(v).length > 0),
                F(2),
            ),
        ),
    ];
};

/** Eats `food`, the first kind held, to `to` Hitpoints where `when` holds and there are fewer than `below`. */
export const eatUp = (name: string, food: readonly string[], below: number, to: number, when: If): Step =>
    raw(c =>
        phase(eat, v => ({ food: food.find(f => v.inv(f) > 0)!, to: Math.min(1, to / v.hp.max) }), {
            name,
            when: staged(c, toCond(when), v => v.hp.current < Math.min(below, v.hp.max), any(...food)),
            ...F(3),
        }),
    );
