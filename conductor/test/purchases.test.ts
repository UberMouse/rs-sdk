// Every shop purchase of the Iron Man route, played by the shop task at a shelf one unit under its stock and at an empty one
// that comes back at the shop's own rate and prices, with nobody else buying. A purchase that ends with nothing, or failed,
// has to be named here with what the route does then; one that stops the route too, with why.
// The purse is not judged: each is played with far more coins than it can take.
import { describe, expect, test } from 'bun:test';
import { configId } from '../lib/packs';
import { definePlan, phase, type Phase, type PlanView } from '../lib/plan';
import { COUNTER_TICKS, type ShelfLack } from '../lib/restock';
import { planView } from '../lib/plan/view';
import type { LegSpec } from '../lib/route';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import type { EndedRun } from '../lib/task';
import shop from '../tasks/shop';
import { type Counter, CounterDriver, counterOf, type Purchased as Params } from './shop-counter';
import magic from '../plans/magic-blast-giants';
import { simulate, simulatePlan } from './simulate';
import { ended } from './view';
import { world } from './world';

const PARTS = [
    '1-start',
    '2-fishing',
    '3-quests-crafting',
    '4-unlocks',
    '5-ranged-prayer',
    '6-magic-smithing',
    '7-herblore',
    '8-slayer',
    '9-runecraft',
];

/** What the plan does with nothing from an empty shelf: the leg goes on. */
const GOES_ON: Record<string, string> = {
    'mithril-scimitar/buy': 'asks for the Steel scimitar next, then waits for an Iron one',
    'magic-kit/zaff': 'Air runes for every bolt instead of a Staff of air; more pockets without the Staff of fire',
    'magic-kit/aubury': 'Wind Bolts on a Staff of air; without one the Paladins wait for magic-kit-late',
    'magic-blast-giants/zaff': 'casts with bought Air and Fire runes; zaff-fire and zaff-air fetch the staves later',
    'magic-blast-giants/buy-death': 'Fire Bolt with Chaos runes, else Fire Strike with Mind runes',
    'magic-blast-giants/buy-chaos': 'Fire Strike with Mind runes',
    'magic-blast-giants/buy-mind': 'waits at the counter (one back in 10 ticks), then the leg is put off to part 4',
    'magic-blast-giants/buy-air': 'waits at the counter (one back in 10 ticks), then the leg is put off to part 4',
    'magic-blast-giants/buy-fire': 'Wind Strike, or waits at the counter as above',
    'zaff-air/zaff': 'waits 50 ticks and asks again, up to 20 times: one restock',
    'zaff-fire/zaff': "Fire runes from Aubury's in its place",
    'zaff-fire/fire-runes': 'the bows without them are banked',
    'yew-kit/buy-fire': "zaff-fire asks at Zaff's and Aubury's",
    'druidic-ritual/pestle': 'holy-grail asks Frincos, buy-pestle Jatix again',
    'holy-grail/pestle': 'as druidic-ritual',
    'buy-pickaxe/rune': 'the Adamant one on the same counter',
    'entrana-buckets/buy': "the quests do with the tutorial's",
    ...Object.fromEntries(
        ['harpoon-99', 'food-stock', 'ghast-food', 'goutweed-food', 'yard-food'].flatMap(plan => [
            [`${plan}/buy-harpoon`, 'the cage, and another look at each bank trip'],
            [`${plan}/buy-pot`, 'as for the Harpoon: only both bare stop it'],
        ]),
    ),
    'jungle-potion/cures': 'goes without the cures',
    'knight-coins-opening/bread': "merlins-prep buys the beggar's loaf",
    'silver-bar/buy': 'mines the ore and smelts it',
    'silver-bar/bread': "death-plateau buys Tenzing's loaves",
    'gnome-errands/special': "death-plateau throws Harold's dice sober, and fetches one itself when it has lost",
    'mortton-temple/pool-vials':
        'the leg ends as it would have; Herblore asks Aemad and Jatix, then goes to Razmire itself',
    'mortton-temple/supplies': 'waits 100 ticks and asks again',
    'fletch-arrows/buy-tips': 'Iron tips to Fletching 40, then willow longbows',
    'ghast-arrows/buy-iron-arrow': 'fewer arrows',
    'ghast-ranged/lowe-iron': 'Steel from the same counter',
    'ghast-prayer/lowe-iron': 'Steel from the same counter',
    'slayer-supplies/buy-air-rune': 'the block asks Aubury (rune-buy), else it walks',
    'slayer-supplies/buy-earth-rune': 'walks',
    'slayer-supplies/buy-water-rune': 'walks',
    'slayer-supplies/buy-fire-rune': 'walks',
    'yew-kit/buy': 'the bows without a Nature rune stay banked, and knight-coins steals what they would have paid',
    'guild-natures/buy': 'smithing-furnace makes the bars left',
    'guild-runes-teleport/buy': 'the quest legs walk where they would cast',
    'guild-runes-early/buy': "part 6's visit asks again",
    'goutweed-potions-slayer/aemad': 'pours its own potions out for the Vials, then Jatix, then Razmire',
    'goutweed-potions-slayer/razmire':
        'brews with the Vials there are; with none it ends shelf-short, for the wait logged out',
    'goutweed-potions/aemad': 'pours its own potions out for the Vials, then Jatix, then Razmire',
    'goutweed-potions/razmire':
        'brews with the Vials there are; with none it ends shelf-short, for the wait logged out',
};
/** What may stop the route at an empty shelf. */
const STOPS: Record<string, string> = {
    // one Law or Nature rune is back in 300 ticks: what the shelf has is all there is
    'ghast-ranged/lowe-steel': 'under 100 arrows of Iron and Steel together after the waits logged out',
    'ghast-prayer/lowe-steel': 'as in ghast-ranged',
    'guild-laws-herblore/buy': 'no Law runes for the way out of the troll camp',
    'guild-runes-ironman/buy': 'under 40 Law runes or 100 Fire runes after the waits logged out',
    'slayer-supplies/buy-law-rune': 'under 20 Law runes after the waits logged out',
    'guild-runes-rc/buy': 'under 31 Law runes, or 9 short of the Water and Air runes',
};
/** Not played: the purchase hangs on more than a plain view of the account shows. */
const NOT_PLAYED: Record<string, string> = {
    'slayer-chaeldar/gear-buy': "the task's gear; slayer.test.ts has its prices at an empty shelf",
    'slayer-chaeldar/rune-buy': 'with a task just done only; played in plans/slayer-runes.test.ts',
};

const SKILLS =
    'Attack Defence Strength Hitpoints Ranged Prayer Magic Cooking Woodcutting Fletching Fishing Firemaking Crafting Smithing Mining Herblore Agility Thieving Slayer Runecraft'.split(
        ' ',
    );
const START = SKILLS.reduce(
    (w, skill) => w.skill(skill, 85),
    world()
        .player({ at: { x: 3000, z: 3400 }, hp: 85, maxHp: 85 })
        .inv('Coins', 100_000),
).build();

interface Purchase {
    id: string;
    params: Params;
    counter: Counter;
    stops: boolean;
    /** Found empty, the phase goes on to the next shop (lib/shops.ts). */
    goesOn: boolean;
    phase?: Phase;
}

/** A counter where others buy each unit in the tick it comes back. */
class Drained extends CounterDriver {
    protected override refill(): void {}
}

/** A visit that found nothing of what it was for. */
const emptied = ({ npc, buy = [] }: Params): EndedRun => ({
    status: 'failed',
    reason: 'sold out',
    code: 'sold-out',
    xpGained: {},
    inventoryDelta: {},
    diagnostics: { soldOut: buy.map(({ item, count }): ShelfLack => ({ shop: npc, item, short: count, each: 100 })) },
});

/** Each distinct purchase of the route, once. */
async function purchases(): Promise<{ bought: Purchase[]; unplayed: string[]; stuck: string[] }> {
    const bought = new Map<string, Purchase>();
    const unplayed = new Set<string>();
    /** Failed, and no phase of the plan can go on: `continue` never picks the phase that failed last. */
    const stuck: string[] = [];
    const add = (id: string, params: Params, stops: boolean, played?: Phase, v?: PlanView) => {
        const { npc, at, trade, buy = [] } = params;
        // the same order in lots, the store's per-call limit, is one line
        const key = JSON.stringify([id, npc, at, trade, buy]);
        if (buy.length && !bought.has(key))
            bought.set(key, {
                id,
                params,
                counter: counterOf(params),
                stops,
                goesOn: !!v && !!played?.elsewhere?.(emptied(params), v),
                ...(played && { phase: played }),
            });
    };
    for (const part of PARTS) {
        const { def: route } = await loadRoute(`ironman-${part}`);
        const { plans } = await loadRoutePlans(route);
        for (const spec of route.legs.flatMap((l): LegSpec[] => [l, ...(l.prep ?? [])])) {
            const def = plans.get(spec)?.def;
            if (!def) {
                if (spec.task?.name === 'shop') add(`${spec.name}/(task)`, spec.params as Params, true);
                continue;
            }
            const after = (runs: number, counted: string[] = []) =>
                planView(START, {
                    def,
                    summaries: new Map(def.phases.map(p => [p.name, ended(runs)])),
                    last: null,
                    counted: new Map(counted.map(name => [name, 1])),
                    bank: new Map([['Coins', 100_000]]),
                    journal: { text: () => undefined, age: () => undefined },
                    slayer: undefined,
                });
            const v = after(0);
            const read = (p: Phase, w = v) =>
                (typeof p.params === 'function' ? (p.params as (x: PlanView) => Params)(w) : p.params) as Params;
            const onFail = (p: Phase) => p.onFail ?? def.defaults?.onFail ?? 'fail';
            /** An empty shelf it counts, after which it is not picked again. */
            const doneWith = (p: Phase) => {
                const counted = p.counts?.({ status: 'failed', code: 'sold-out' } as EndedRun, v) ?? [];
                return counted.length > 0 && p.when?.(after(1, counted)) === false;
            };
            /** Its failures in a row end the plan: not where another phase takes over, or it asks for something else next. */
            const ends = (p: Phase) =>
                onFail(p) === 'fail' ||
                (onFail(p) === 'retry' &&
                    !doneWith(p) &&
                    JSON.stringify(read(p).buy) === JSON.stringify(read(p, after(1)).buy));
            for (const p of def.phases.filter(x => x.task.name === 'shop')) {
                const id = `${def.name}/${p.name}`;
                if (id in NOT_PLAYED) unplayed.add(id);
                else add(id, read(p), ends(p), p, v);
                const applies = (x: Phase) => (!x.when || x.when(v)) && !x.until?.(v);
                if (onFail(p) === 'continue' && applies(p) && !def.phases.some(x => x !== p && applies(x)))
                    stuck.push(id);
            }
        }
    }
    return { bought: [...bought.values()], unplayed: [...unplayed], stuck };
}

/** Plays it with `left` of each line's stock on the shelf. */
async function play({ params, counter }: Purchase, left: (stock: number) => number, coins?: number) {
    const driver = new CounterDriver(params.at ?? { x: 3200, z: 3200 }, counter, left, coins);
    const { result } = await simulate(shop, { params: params as unknown as Record<string, unknown>, driver });
    return {
        ok: result.status === 'done' && driver.spent > 0,
        ticks: driver.state().tick,
        failed: result.status !== 'done',
    };
}

/** The ticks one run of the purchase's phase plays at a drained counter, its own retries with it. */
const login = async ({ params, counter, phase: p }: Purchase, waitsOut?: true) => {
    const driver = new Drained(params.at ?? { x: 3200, z: 3200 }, counter, () => 0);
    const { onFail = 'fail', maxFails } = p ?? {};
    const def = definePlan({
        name: 'counter',
        phases: [phase(shop, params as never, { name: 'buy', onFail, ...(maxFails && { maxFails }) })],
    });
    await simulatePlan(def, { driver, ...(waitsOut && { waitsOut }) });
    return driver.state().tick;
};

describe('every purchase of the route', async () => {
    const { bought, unplayed, stuck } = await purchases();

    test('the ones not played are those named', () => {
        expect(unplayed.toSorted()).toEqual(Object.keys(NOT_PLAYED).toSorted());
    });

    test('a purchase the plan goes on without leaves it a phase to go on with', () => {
        expect(stuck).toEqual([]);
    });

    test('from an empty shelf it gets something, or is named with what the route does without', async () => {
        const without = new Set<string>();
        const failed: string[] = [];
        for (const p of bought) {
            const r = await play(p, () => 0);
            if (r.ok || p.goesOn) continue;
            without.add(p.id);
            if (r.failed && p.stops) failed.push(p.id);
        }
        expect([...without].toSorted()).toEqual([...Object.keys(GOES_ON), ...Object.keys(STOPS)].toSorted());
        // a failure that ends its plan is no way to go on
        expect(failed.filter(id => id in GOES_ON)).toEqual([]);
    }, 60_000);

    test('from an empty shelf these go on to another shop', () => {
        const on = new Set(bought.filter(p => p.goesOn).map(p => p.id));
        for (const id of [
            'crafting80/buy-shears',
            'ew-prep/shop-hammer',
            'ew-prep/shop-needle-thread',
            'fly-85/buy-feathers',
            'gnome-errands/groceries',
            'ks-prep/shop-containers',
            'ks-prep/shop-flour',
            'merlins-prep/buy-tinderbox-bucket',
            'plague-kit/buckets',
            'plague-kit/groceries',
            'plague-kit/rope',
            'shantay-shopping/buy',
            'slayer-supplies/buy-rope',
            'waterfall-rush/buy-runes',
        ])
            expect([id, on.has(id)]).toEqual([id, true]);
    });

    test('with nothing ever on the shelf, a login of a route that waits logged out plays next to none of it there', async () => {
        const slow: string[] = [];
        for (const p of bought) {
            const [before, after] = [await login(p), await login(p, true)];
            if (process.env.SHELF_TICKS) console.log(`${p.id} | ${before} | ${after}`);
            if (after > COUNTER_TICKS + 60 || after > before) slow.push(`${p.id}: ${before} -> ${after}`);
        }
        expect(slow).toEqual([]);
    }, 120_000);

    test('one unit under stock stops none', async () => {
        const short: string[] = [];
        for (const p of bought) if (!(await play(p, n => n - 1)).ok && !p.goesOn) short.push(p.id);
        expect(short.filter(id => !(id in GOES_ON))).toEqual([]);
    }, 60_000);

    test("the teleport runes' visit ends done at a bare shelf, a short one and with a short purse, and so does its leg", async () => {
        const visit = bought.find(p => p.id === 'guild-runes-teleport/buy')!;
        expect((await play(visit, () => 0)).failed).toBe(false);
        expect(await play(visit, () => 3)).toMatchObject({ ok: true, failed: false });
        expect(await play(visit, n => n, 100)).toMatchObject({ ok: true, failed: false });
        for (const part of ['2-fishing', '4-unlocks']) {
            const { def } = await loadRoute(`ironman-${part}`);
            const legs = def.legs.filter(l => l.plan === 'guild-runes-teleport');
            expect(legs.map(l => l.enough?.({} as PlanView))).toEqual([true]);
        }
    });

    test('at a full shelf no tick goes to waiting', async () => {
        for (const p of bought) {
            const { params } = p;
            const now = await play(p, n => n);
            const before = await play({ ...p, params: { ...params, patience: 0 } as Params }, n => n);
            if (before.ok) expect([p.id, now.ticks]).toEqual([p.id, before.ticks]);
        }
    }, 60_000);
});

// mPfVqXgFu, 2026-12-23: it asked and waited at this counter on play time, round after round.
test('Magic at a counter others emptied asks once and ends with what was sold out, for the route to wait logged out', async () => {
    const AUBURY = { x: 3253, z: 3402 };
    const lines = ['Death rune', 'Chaos rune', 'Mind rune'];
    const counter = counterOf({ npc: 'Aubury', buy: lines.map(item => ({ item, count: 1 })) });
    const carrying = world()
        .player({ combatLevel: 47 })
        .skill('Magic', 1, 0)
        .skill('Prayer', 1, 0)
        .inv('Swordfish', 8, { id: configId('obj', 'swordfish') })
        .inv('Staff of fire', 1, { id: configId('obj', 'staff_of_fire') });
    const driver = new CounterDriver(AUBURY, counter, () => 0, 16_057, carrying);
    const { result } = await simulatePlan(magic, { driver });
    expect(result.reason).toContain('runes-short');
    expect(result.soldOut?.map(l => l.item)).toEqual(expect.arrayContaining(lines));
    expect(driver.state().tick).toBeLessThan(40);
});
