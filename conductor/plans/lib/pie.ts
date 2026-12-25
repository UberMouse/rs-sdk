// Another Redberry pie for the Knight's Sword, from nothing: a death before Thurgo has eaten the first loses it, and what baked
// that one (ks-prep, sword-pie) stops once the quest has begun. Flour and berries are Wydin's at Port Sarim; the dish, the
// sink and the range are in the kitchen of Varrock Palace, next to Reldo. Every step goes by the pack; a burnt pie leaves its dish.
import type { PlanView } from '@conductor/lib/plan';
import { nearestMan } from '@conductor/plans/leg-coins';
import { REDBERRY_PIE, TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import { combine, one, topUp } from '@conductor/plans/lib/phases';
import {
    all,
    type Cond,
    get,
    item,
    mix,
    raw,
    stage,
    staged,
    type Step,
    task,
    use,
} from '@conductor/plans/lib/quest-steps';
import { shopping } from '@conductor/plans/lib/shelves';
import bank from '@conductor/tasks/bank';
import fill from '@conductor/tasks/fill';
import thieving from '@conductor/tasks/thieving';

const [FLOUR, BERRIES, JUG, WATER, DISH] = ['Pot of flour', 'Redberries', 'Jug', 'Jug of water', 'Pie dish'] as const;
const [DOUGH, SHELL, UNCOOKED, BURNT] = ['Pastry dough', 'Pie shell', 'Uncooked berry pie', 'Burnt pie'] as const;
/** What is on its way to being the pie: kept at a bank while one is due. */
export const PIE_PARTS: readonly string[] = [FLOUR, BERRIES, JUG, WATER, DISH, DOUGH, SHELL, UNCOOKED];
const KITCHEN = { x: 3222, z: 3494 };
/** Of each, dearer off a shelf that others have been at. */
const COST: Readonly<Record<string, number>> = { [FLOUR]: 16, [BERRIES]: 9, [JUG]: 5 };
/** Taken from a bank that has them: a pie or two may burn. */
const PURSE = 100;

const none =
    (...items: readonly string[]): Cond =>
    v =>
        items.every(i => v.inv(i) === 0);
const doughDue = none(DOUGH, SHELL, UNCOOKED);
const dishDue = none(DISH, SHELL, UNCOOKED);
/** What a shop still has to give. */
const toBuy = (v: PlanView): string[] => [
    ...(doughDue(v) && v.inv(FLOUR) === 0 ? [FLOUR] : []),
    ...(v.inv(BERRIES) + v.inv(UNCOOKED) === 0 ? [BERRIES] : []),
];
const jugDue: Cond = v => doughDue(v) && none(JUG, WATER)(v);
/** Slots that the parts still to come take. */
const slots = (v: PlanView) => toBuy(v).length + (jugDue(v) ? 1 : 0) + (dishDue(v) && v.inv(BURNT) === 0 ? 1 : 0);
/** Coins that the shops still to come take. */
const cost = (v: PlanView) => [...toBuy(v), ...(jugDue(v) ? [JUG] : [])].reduce((n, part) => n + COST[part]!, 0);
const poor: Cond = v => v.coins < cost(v);

/** The way to one while `due`; `roomBy` gives the deposits that free so many slots. */
export const bakePie = (due: Cond, roomBy: (v: PlanView, slots: number) => { item: string }[]): Step =>
    stage(
        due,
        use('pie-cook', UNCOOKED, 'Range', [3222, 3496, 2, 0], v => v.inv(UNCOOKED) > 0, {
            // baked or burnt: no message says so in time (26 ticks waited, 2026-12-25)
            until: v => v.inv(UNCOOKED) === 0,
            retry: 4,
            obtains: [REDBERRY_PIE],
        }),
        mix('pie-berries', SHELL, BERRIES, undefined, v => v.inv(SHELL) > 0 && v.inv(BERRIES) > 0),
        mix('pie-shell', DISH, DOUGH, undefined, v => v.inv(DISH) > 0 && v.inv(DOUGH) > 0),
        // flour and water ask which dough
        raw(c =>
            combine(
                'pie-dough',
                { use: `^${FLOUR}$`, on: `^${WATER}$`, choice: `^${DOUGH}` },
                staged(c, v => doughDue(v) && v.inv(FLOUR) > 0 && v.inv(WATER) > 0),
                { onFail: 'retry', maxFails: 3 },
            ),
        ),
        item(
            'pie-burnt',
            BURNT,
            'Empty Dish',
            all(dishDue, v => v.inv(BURNT) > 0),
            { obtains: [DISH] },
        ),
        // the coins of a Man want a slot too
        task(
            'pie-coins',
            bank,
            v => ({ deposit: roomBy(v, slots(v) + 1), withdraw: [topUp('Coins', PURSE)] }),
            all(poor, v => v.bank('Coins') !== 0),
            { retry: 3 },
        ),
        task(
            'pie-man',
            thieving,
            v => ({ npc: 'Man', area: { ...nearestMan(v), level: 0 }, food: TUTORIAL_FOOD }),
            poor,
            {
                until: v => !poor(v),
                retry: 5,
            },
        ),
        task(
            'pie-room',
            bank,
            v => ({ deposit: roomBy(v, slots(v)) }),
            v => v.free < slots(v) && roomBy(v, slots(v)).length > 0,
            { retry: 3 },
        ),
        raw(c =>
            shopping(v => ({ npc: 'Wydin', at: { x: 3014, z: 3204, level: 0 }, buy: one(...toBuy(v)) }), {
                name: 'pie-groceries',
                when: staged(c, v => toBuy(v).length > 0),
                obtains: [FLOUR, BERRIES],
                onFail: 'retry',
                maxFails: 3,
            }),
        ),
        // on the way from Port Sarim to the kitchen
        raw(c =>
            shopping(
                { npc: 'Shop keeper', at: { x: 3218, z: 3413, level: 0 }, buy: one(JUG) },
                { name: 'pie-jug', when: staged(c, jugDue), obtains: [JUG], onFail: 'retry', maxFails: 3 },
            ),
        ),
        get('pie-dish', [KITCHEN.x, KITCHEN.z, 4, 0], [DISH], dishDue, { retry: 4 }),
        task('pie-water', fill, { container: JUG, area: { ...KITCHEN, radius: 4, level: 0 } }, v => v.inv(JUG) > 0),
    );
