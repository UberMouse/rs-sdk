// Another Redberry pie for the Knight's Sword, from nothing: a death before Thurgo has eaten the first loses it, and what baked
// that one (ks-prep, sword-pie) stops once the quest has begun. The dish is made: the one on the table of Varrock Palace may be
// another player's, and only Frenita in Yanille sells one. A Jug and water in Lumbridge or Varrock, Varrock's west mine and the wheel of
// Barbarian Village, then Wydin's flour and berries, and Rimmington's sink and range on the way to Thurgo: 376 ticks of walking,
// 470 by Rimmington's clay (planWay, 2026-12-25). Every step goes by the pack; a burnt pie leaves its dish.
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { coinsFor, type RoomBy, roomFor } from '@conductor/plans/lib/again';
import { REDBERRY_PIE } from '@conductor/plans/lib/named';
import { combine, one } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    type Cond,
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
import { pz } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import crafting from '@conductor/tasks/crafting';
import fill from '@conductor/tasks/fill';
import mining from '@conductor/tasks/mining';

const [FLOUR, BERRIES, JUG, WATER, DISH] = ['Pot of flour', 'Redberries', 'Jug', 'Jug of water', 'Pie dish'] as const;
const [DOUGH, SHELL, UNCOOKED, BURNT] = ['Pastry dough', 'Pie shell', 'Uncooked berry pie', 'Burnt pie'] as const;
const [CLAY, SOFT, UNFIRED] = ['Clay', 'Soft clay', 'Unfired pie dish'] as const;
/** What is on its way to being the pie: kept at a bank while one is due. */
export const PIE_PARTS: readonly string[] = [
    FLOUR,
    BERRIES,
    JUG,
    WATER,
    DISH,
    DOUGH,
    SHELL,
    UNCOOKED,
    CLAY,
    SOFT,
    UNFIRED,
];
/** Crafting for the dish, and Cooking for the berries and the range (pies.struct): the shell takes none. */
const SHAPES = 7;
const BAKES = 10;
/** Of each, dearer off a shelf that others have been at. */
const COST: Readonly<Record<string, number>> = { [FLOUR]: 16, [BERRIES]: 9, [JUG]: 5 };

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
/** No clay yet that is soft: it takes a jug of water, the dough another. */
const softDue = all(dishDue, none(SOFT, UNFIRED, BURNT));
const jugDue = all(any(softDue, doughDue), none(JUG, WATER));
/** A general store and the fountain beside it: where a death leaves the bot, and by Varrock's west bank, where it gets its food (141 ticks nearer from there). */
const LUMBRIDGE = { store: { x: 3211, z: 3246 }, fountain: { x: 3221, z: 3226 } };
const VARROCK = { store: { x: 3218, z: 3413 }, fountain: { x: 3238, z: 3434 } };
const jugAt = (v: PlanView) => (pz(v) > 3340 ? VARROCK : LUMBRIDGE);
/** Slots that the parts still to come take: dough leaves the flour's pot too. */
const slots = (v: PlanView) =>
    toBuy(v).length + [jugDue(v), softDue(v) && v.inv(CLAY) === 0, doughDue(v)].filter(Boolean).length;
const inStore = (v: PlanView, part: string) => (v.bank(part) ?? 0) > 0;
const owned = (v: PlanView, part: string) => v.inv(part) > 0 || inStore(v, part);
/** What the bank has of the pie: the furthest it had come, then what that still takes. What is held already is as good. */
const inBank = (v: PlanView): string[] => {
    const best = (...parts: string[]) => parts.filter(p => owned(v, p)).slice(0, 1);
    const pastry = best(UNCOOKED, SHELL);
    const [dish, dough] = [best(DISH, BURNT, UNFIRED, SOFT, CLAY), best(DOUGH, FLOUR)];
    const dry = dough[0] === DOUGH && dish.length > 0 && dish[0] !== CLAY;
    const parts = pastry.length ? pastry : [...dish, ...dough, ...(dry ? [] : best(WATER, JUG))];
    return [...parts, ...(pastry[0] === UNCOOKED ? [] : best(BERRIES))].filter(p => v.inv(p) === 0);
};
/** The dish, or what it is made into: clay is none without the Crafting. */
export const PIE_DISHES: readonly string[] = [UNCOOKED, SHELL, DISH, BURNT];
const dished = (v: PlanView) => PIE_DISHES.some(p => owned(v, p));
/** Why no pie can be made while `due`, for the plan's `deadEnds`: nothing is fetched for it then. */
export const pieStops = (due: Cond): Record<string, (v: PlanView) => boolean> => ({
    [`another pie takes Cooking ${BAKES}`]: v => due(v) && v.level('Cooking') < BAKES,
    [`another pie's dish takes Crafting ${SHAPES}, and none is in the pack or the bank`]: v =>
        due(v) && !dished(v) && v.level('Crafting') < SHAPES,
});
/** Coins that the shops still to come take. */
const cost = (v: PlanView) => [...toBuy(v), ...(jugDue(v) ? [JUG] : [])].reduce((n, part) => n + COST[part]!, 0);

/** The way to one while `due`; `roomBy` gives the deposits that free so many slots. */
export const bakePie = (due: Cond, roomBy: RoomBy): Step =>
    stage(
        all(due, v => !Object.values(pieStops(due)).some(stops => stops(v))),
        use('pie-cook', UNCOOKED, 'Range', [2969, 3209, 2, 0], v => v.inv(UNCOOKED) > 0, {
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
        task(
            'pie-bank',
            bank,
            v => ({
                deposit: roomBy(v, inBank(v).length),
                withdraw: inBank(v).map(part => ({ item: part, count: 1 })),
            }),
            v => inBank(v).length > 0,
            { retry: 3 },
        ),
        // the coins of a Man want a slot too
        roomFor('pie-room', roomBy, v => slots(v) + (v.coins > 0 || cost(v) === 0 ? 0 : 1)),
        coinsFor(['pie-coins', 'pie-man'], cost, roomBy, slots),
        raw(c =>
            shopping(v => ({ npc: 'Shop keeper', at: { ...jugAt(v).store, level: 0 }, buy: one(JUG) }), {
                name: 'pie-jug',
                when: staged(c, jugDue),
                obtains: [JUG],
                onFail: 'retry',
                maxFails: 3,
            }),
        ),
        task('pie-clay-water', fill, v => ({ container: JUG, area: { ...jugAt(v).fountain, radius: 3, level: 0 } }), [
            softDue,
            v => v.inv(JUG) > 0,
        ]),
        task(
            'pie-clay',
            mining,
            { rock: 'clay', onFull: 'stop', count: 1, area: { x: 3178, z: 3371, radius: 12, level: 0 } },
            [softDue, none(CLAY)],
            { retry: 5, obtains: [CLAY] },
        ),
        // softens the clay as well; a dish that cracks in the oven takes other clay
        task(
            'pie-dish',
            crafting,
            { product: 'pie dish', area: { ...place('pottery-wheel:barbarian-village').area(6), level: 0 } },
            [dishDue, none(BURNT)],
            { retry: 4, obtains: [DISH] },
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
        task(
            'pie-water',
            fill,
            { container: JUG, area: { x: 2966, z: 3209, radius: 3, level: 0 } },
            v => v.inv(JUG) > 0,
        ),
    );
