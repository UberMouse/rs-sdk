// jungle-potion: a herb found in the Jogre cave is carried out before it is identified (Identify refuses in combat).
import { describe, expect, test } from 'bun:test';
import { planParams, type PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import plan, { CURES, JUNGLE_COINS } from '../../plans/jungle-potion';
import shop from '../../tasks/shop';
import { shopReact } from '../react';
import interact from '../../tasks/interact';
import { simulate } from '../simulate';
import { ended } from '../view';
import { type World, world } from '../world';

const CAVE = { x: 2866, z: 9517 };
const noJournal = { text: () => null, age: () => null };
const viewOf = (w: World, runs: Record<string, number> = {}) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, ended(runs[p.name] ?? 0)])),
        last: null,
        bank: null,
        journal: noJournal as never,
        slayer: undefined,
    });
const picks = (v: PlanView) => plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
const found = (at: { x: number; z: number }) =>
    world().player({ at, inCombat: true }).quests({ junglepotion: 'started' }).inv('Unidentified herb', 1, { id: 199 });

const params = (name: string) => planParams(plan).phases[plan.phases.findIndex(p => p.name === name)]?.params;

describe('jungle-potion: the cave herb', () => {
    test('underground it climbs out, as an escape, instead of identifying', () => {
        expect(picks(viewOf(found(CAVE)))).toBe('cave-out');
        const i = plan.phases.findIndex(p => p.name === 'cave-out');
        expect(planParams(plan).phases[i]?.params).toMatchObject({ escape: true });
    });

    const underground = world().player({ at: CAVE }).quests({ junglepotion: 'started' });

    test('with the darkness clue the wall is searched, as an escape a Jogre cannot refuse', () => {
        expect(picks(viewOf(underground.recentDialog(['It grows in darkness.'])))).toBe('cave-herb');
        expect(params('cave-herb')).toMatchObject({ escape: true });
    });

    test('with nothing to search for down there it climbs out: a herb held, or no clue after a restart', () => {
        const purse = underground.inv('Rogues purse', 1, { id: 1534 }).recentDialog(['It grows in darkness.']);
        expect(picks(viewOf(purse))).toBe('cave-out');
        expect(picks(viewOf(underground))).toBe('cave-out');
    });

    test('with no food and at most half HP it leaves the Jogres, and does not go back in', () => {
        const hurt = underground.player({ hp: 5 }).recentDialog(['It grows in darkness.']);
        expect(picks(viewOf(hurt))).toBe('cave-out');
        const above = hurt.player({ at: { x: 2824, z: 3117 } });
        expect(picks(viewOf(above))).toBeUndefined();
        expect(picks(viewOf(above.inv('Lobster', 1, { id: 379 })))).toBe('cave-in');
        expect(picks(viewOf(hurt.inv('Lobster', 1, { id: 379 })))).toBe('cave-herb');
    });

    test('the animation of a Jogre hit is not the search: done only once the herb shows', async () => {
        const wall = underground.player({ inCombat: true }).loc('Fungus covered Cavern wall', CAVE.x + 1, CAVE.z, {
            options: ['Search'],
        });
        const r = await simulate(interact, {
            params: params('cave-herb') as never,
            timeline: wall.series(30, (w, i) => {
                if (i >= 8) return w.recentDialog(['You find a herb.']);
                return i >= 2 ? w.player({ animId: 424 }) : w;
            }),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toContain('You find a herb');
    });

    test('a failed climb or search is tried again', () => {
        for (const name of ['cave-herb', 'cave-out'])
            expect(plan.phases.find(p => p.name === name)).toMatchObject({ onFail: 'retry', maxFails: 4 });
    });

    test('above ground it is identified', () => {
        expect(picks(viewOf(found({ x: 2830, z: 3118 })))).toBe('identify');
    });
});

describe('jungle-potion: the cures for the Cave crawlers', () => {
    const out = world()
        .player({ at: { x: 2824, z: 3117 } })
        .quests({ junglepotion: 'started' })
        .recentDialog(['It grows in darkness.'])
        .inv('Rogues purse', 1, { id: 1534 });
    /** The purse the route gives at the least, for three cures, and one for all of them; the fare out is paid. */
    const earned = out.inv('Coins', JUNGLE_COINS - 30);
    const rich = out.inv('Coins', 30 + CURES * 489 + 5);
    const visit = plan.phases.find(p => p.name === 'cures')!;
    const order = (v: PlanView) => (typeof visit.params === 'function' ? visit.params(v) : visit.params);
    const cure = 'Antipoison(3)';
    const vial = 'Vial of water';

    for (const [stock, water] of [
        [10, 50],
        [10, 0],
        [4, 50],
        [0, 50],
        [0, 0],
    ] as const) {
        test(`one visit with ${stock} cures and ${water} water vials on the shelf`, async () => {
            const w = rich.player({ at: { x: 2767, z: 3122 } }).npc('Jiminua', 2767, 3123, { options: ['Trade'] });
            expect(picks(viewOf(w))).toBe('cures');
            const r = await simulate(shop, {
                params: order(viewOf(w)) as never,
                timeline: w.series(1),
                react: shopReact([
                    { name: cure, id: 175, count: stock, buyPrice: 432 },
                    { name: vial, id: 227, count: water, buyPrice: 3 },
                ]),
            });
            expect(r.result.status).toBe('done');
            expect(r.sends.filter(s => s === 'Trade Jiminua')).toHaveLength(1);
            expect(r.result.inventoryDelta[cure] ?? 0).toBe(Math.min(stock, CURES));
            expect(r.result.inventoryDelta[vial] ?? 0).toBe(water ? 1 : 0);
            expect(picks(viewOf(w, { cures: 1 }))).toBe('hand-in');
        });
    }

    test('only missing lines are ordered, including a vial alone', () => {
        const held = rich.inv(cure, 1, { id: 175 });
        expect(picks(viewOf(held))).toBe('cures');
        expect(order(viewOf(held))).toMatchObject({ buy: [{ item: vial, count: 20 }] });
        for (const v of [
            viewOf(rich.inv(vial, 1, { id: 227 })),
            { ...viewOf(rich), bank: (i: unknown) => (i === vial ? 1 : 0) },
        ])
            expect(order(v)).toMatchObject({ buy: [{ item: cure, count: CURES }] });
        expect(picks(viewOf(held.inv(vial, 1, { id: 227 })))).toBe('hand-in');
    });

    test('reserve the return fare even at empty-shelf prices and continue after a shop failure', () => {
        expect(JUNGLE_COINS).toBe(60 + CURES * 489 + 5);
        expect(picks(viewOf(out.inv('Coins', 34)))).toBe('hand-in');
        expect(order(viewOf(out.inv('Coins', 35)))).toMatchObject({ buy: [{ item: vial }] });
        expect(visit.onFail).toBe('continue');
    });

    test('spare coins and slots go to more Vials, the cures and two slots left over', () => {
        const fish = (n: number) => rich.inv('Coins', 30 + CURES * 489 + 5 + 300).inv('Swordfish', n, { id: 373 });
        // c6fresh2's pack: 11 free
        expect(order(viewOf(fish(15)))).toMatchObject({
            buy: [
                { item: vial, count: 4, minCount: 0 },
                { item: cure, count: CURES },
            ],
        });
        expect(order(viewOf(fish(2)))).toMatchObject({ buy: [{ count: 17 }, { count: CURES }] });
        // no room to spare: one all the same, and the cures that still go in
        expect(order(viewOf(fish(22)))).toMatchObject({ buy: [{ count: 1 }, { count: 3 }] });
        expect(order(viewOf(rich))).toMatchObject({ buy: [{ count: 1 }, { count: CURES }] });
    });

    test('a smaller purse buys fewer cures, and all of them with what the route earns', () => {
        const bought = (coins: number) => {
            const o = order(viewOf(out.inv('Coins', coins))) as { buy: { item: string; count: number }[] };
            return o.buy.find(b => b.item === cure)?.count ?? 0;
        };
        expect(order(viewOf(earned))).toMatchObject({ buy: [{ count: 1 }, { count: CURES }] });
        const asked = Array.from({ length: 6 }, (_, n) => bought(30 + 5 + n * 489));
        expect(asked).toEqual([0, 1, 2, 3, 4, 5]);
        expect(bought(30 + 5 + 489 - 1)).toBe(0);
        expect(bought(100_000)).toBe(CURES);
    });

    test('not for an earlier herb', () => {
        const first = world()
            .player({ at: { x: 2809, z: 3086 } })
            .quests({ junglepotion: 'started' })
            .inv('Coins', JUNGLE_COINS)
            .inv('Snake weed', 1, { id: 1526 });
        expect(picks(viewOf(first.recentDialog(['kisses the ground'])))).toBe('hand-in');
    });
});

describe('jungle-potion: which herb counts', () => {
    const above = world()
        .player({ at: { x: 2809, z: 3086 } })
        .quests({ junglepotion: 'started' });
    const surplus = above.inv('Sito foil', 1, { id: 1528 });

    test('a surplus earlier herb with the next clue: it searches for the next one', () => {
        expect(picks(viewOf(surplus.recentDialog(['It clings to rocks for its existence.'])))).toBe('rock');
    });

    test('the herb asked for is handed in', () => {
        expect(picks(viewOf(surplus.recentDialog(['where the ground has been blackened'])))).toBe('hand-in');
    });

    test('with no clue in the history it asks Trufitus, herb held or not', () => {
        expect(picks(viewOf(surplus))).toBe('clue');
        expect(picks(viewOf(above))).toBe('clue');
    });
});

describe('jungle-potion: after a death on Karamja', () => {
    const dead = world()
        .player({ at: { x: 3222, z: 3218 } })
        .quests({ junglepotion: 'started' });

    test('it takes the fare from the bank, walks to the quay and sails back', () => {
        expect(picks(viewOf(dead))).toBe('refit');
        const paid = dead.inv('Coins', 300);
        expect(picks(viewOf(paid))).toBe('to-port-sarim');
        expect(picks(viewOf(paid.player({ at: { x: 3028, z: 3217 } })))).toBe('ship');
    });

    test('done, it goes nowhere', () => {
        expect(picks(viewOf(dead.quests({ junglepotion: 'done' })))).toBeUndefined();
    });
});

const firstFrom = (x: number, z: number, level = 0) =>
    picks(viewOf(world().player({ at: { x, z, level } }).inv('Coins', 500, { id: 995 })));

test('from the west of the mainland, upstairs or in a dungeon there it goes to the ship, not to Trufitus', () => {
    const lumbridge = firstFrom(3200, 3220);
    expect(lumbridge).toBeDefined();
    expect([firstFrom(2613, 3091), firstFrom(2595, 3088, 1), firstFrom(2995, 9846)]).toEqual(Array(3).fill(lumbridge));
    expect(firstFrom(2809, 3086)).not.toBe(lumbridge);
});
