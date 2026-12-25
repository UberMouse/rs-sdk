// The teleport runes bought again in the middle of the Slayer block (lib/slayer/runes.ts): when the trip is due and what for,
// and the purchase played at the server's own counters, bare, dear, part-sold and with few coins.
import { describe, expect, test } from 'bun:test';
import { forgetSurplusWaits } from '../../actions/shop';
import { definePlan, type PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import {
    bareKey,
    FARE_COINS,
    RUNE_COINS_TAKEN,
    RUNE_STORES,
    RUNE_TRIP_LOST,
    runeCounts,
    shortKey,
    SHELF_BACK_TICKS,
    spareRunes,
    TELEPORT_RUNES,
    runeOrder,
} from '../../lib/slayer/runes';
import type { ShelfSeen } from '../../lib/shelf-memory';
import { MAX_XP } from '../../lib/xp';
import chaeldar from '../../plans/slayer-chaeldar';
import { CounterDriver, counterOf } from '../shop-counter';
import { simulatePlan } from '../simulate';
import { ended } from '../view';
import { world } from '../world';

/** The fares and the gear the bank of these views lacks (all but the spear), at an emptied shelf. */
const KEPT = FARE_COINS + 209 + 209 + 5_245 + 4_130;
const LUMBRIDGE = { x: 3221, z: 3218 };
const GUILD = RUNE_STORES.find(s => s.npc === 'Magic Store owner')!;
const AUBURY = RUNE_STORES.find(s => s.npc === 'Aubury')!;
const PLENTY = { 'Law rune': 100, 'Air rune': 320, 'Earth rune': 50, 'Water rune': 240, 'Fire rune': 90 };
const TASK = { name: 'Hellhounds', key: 'hellhounds', count: 70, left: 70, xp: 0 };

interface At {
    at?: { x: number; z: number; level?: number };
    /** Share of the block's XP done. */
    done?: number;
    pack?: Record<string, number>;
    bank?: Record<string, number> | null;
    shelf?: Record<string, Partial<ShelfSeen>>;
    counted?: string[];
    keep?: number;
    task?: typeof TASK | null;
    magic?: number;
    hit?: boolean;
}
const states = ({ at = LUMBRIDGE, done = 0.4, pack = {}, magic = 99, hit }: At) => {
    let w = world()
        .player({ at })
        .skill('Slayer', 86, Math.round(done * MAX_XP))
        .skill('Magic', magic)
        .skill('Prayer', 60);
    for (const s of ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged', 'Herblore']) w = w.skill(s, 99);
    let id = 5000;
    for (const [name, n] of Object.entries({ Lobster: 20, 'Enchanted gem': 1, 'Dramen staff': 1, ...pack }))
        if (name === 'Lobster') for (let i = 0; i < n; i++) w = w.inv('Lobster', i + 1, { id: 379 });
        else if (n) w = w.inv(name, n, { id: name === 'Coins' ? 995 : name === 'Law rune' ? 563 : id++ });
    if (hit)
        w = w
            .player({ inCombat: true, lastDamageTick: w.build().tick })
            .npc('Goblin', at.x + 1, at.z, { index: 3, options: ['Attack'], attacking: true });
    return w.build();
};
const view = (o: At): PlanView =>
    planView(states(o), {
        def: chaeldar,
        summaries: new Map(chaeldar.phases.map(p => [p.name, ended(0)])),
        last: null,
        counted: new Map((o.counted ?? []).map((c, _, all) => [c, all.filter(x => x === c).length])),
        bank:
            o.bank === null
                ? null
                : new Map(
                      Object.entries({ Lobster: 100, Coins: 40_000, 'Leaf-bladed spear': 1, ...PLENTY, ...o.bank }),
                  ),
        shelves: {
            seen: (title, item) => {
                const s = o.shelf?.[`${title}/${item}`];
                return s && { count: 0, ago: 0, ...s };
            },
        },
        journal: { text: () => undefined, age: () => undefined },
        slayer: o.task === undefined ? null : (o.task as never),
        purse: { need: 0, keep: o.keep ?? 0 },
    });
/** The phase the plan picks, with its params. */
const next = (o: At) => {
    const v = view(o);
    const p = chaeldar.phases.find(x => (x.when?.(v) ?? true) && !x.until?.(v));
    const params = typeof p?.params === 'function' ? (p.params as (x: PlanView) => object)(v) : p?.params;
    return {
        name: p?.name,
        ...(params as { buy?: { item: string; count: number }[]; withdraw?: { count: number }[] }),
    };
};
const errand = (o: At) => !!next(o).name?.startsWith('rune-');
/** 9 Law runes left at 40% of the block, the rest of which takes 54 and a trip's least on top. */
const LOW: At = { bank: { 'Law rune': 0 }, pack: { 'Law rune': 9, 'Air rune': 100 } };
const law = (s: Partial<ShelfSeen>) => ({ [`${GUILD.title}/Law rune`]: s });

/** The same with so many coins and no spear. */
const poor = (Coins: number) => ({ ...LOW, bank: { ...LOW.bank, Coins, 'Leaf-bladed spear': 0 } });

describe('when the trip is due', () => {
    test('few Law runes with much of the block left: coins at the bank by the shop, the walk up, the purchase', () => {
        const coins = next(LOW);
        expect(coins).toMatchObject({ name: 'rune-coins', area: { x: 2613, z: 3092 } });
        const price = coins.withdraw![0]!.count;
        expect(price).toBe(52 * 240);
        const paid = { ...LOW, pack: { ...LOW.pack, Coins: price } };
        expect(next(paid)).toMatchObject({ name: 'rune-walk', to: GUILD.at });
        expect(next({ ...paid, at: GUILD.at })).toMatchObject({
            name: 'rune-buy',
            npc: 'Magic Store owner',
            patience: 0,
            buy: [{ item: 'Law rune', count: 52, minCount: 0, maxUnitPrice: 240 }],
        });
    });

    test('the runes that last to 99 make no trip: what the public account held at 434,990 XP', () => {
        const held = { 'Law rune': 65, 'Air rune': 251, 'Earth rune': 24, 'Water rune': 240, 'Fire rune': 182 };
        expect(errand({ done: 434_990 / MAX_XP, bank: held })).toBe(false);
        // nor does a low count, when little is left to do
        expect(errand({ ...LOW, done: 0.95 })).toBe(false);
        expect(errand({ ...LOW, done: 0.9 })).toBe(true);
        expect(errand({ ...LOW, done: 1 })).toBe(false);
    });

    // The casts it still made from each share of the XP on (107,269 ticks, 1 to 99, 2026-12-25).
    test('a trip brings the pack up to most of what UberBot3 still cast, or more', () => {
        const made = { 0.4: [58, 204], 0.6: [34, 126], 0.8: [30, 110], 0.9: [10, 36] };
        for (const [done, [laws, airs]] of Object.entries(made)) {
            const none = { done: Number(done), bank: { 'Law rune': 0, 'Air rune': 0 } };
            const asked = Object.fromEntries(runeOrder(GUILD, view(none)).map(o => [o.item, o.count]));
            expect(asked['Law rune'], `Law from ${done}`).toBeGreaterThanOrEqual(laws! * 0.7);
            expect(asked['Air rune'], `Air from ${done}`).toBeGreaterThanOrEqual(airs! * 0.7);
        }
    });

    test('each rune of the list by the same rule; Aubury for those he sells, the Guild where his shelf is bare', () => {
        for (const { item } of TELEPORT_RUNES) {
            const o = { bank: { [item]: 0 } };
            const store = item === 'Law rune' ? GUILD : AUBURY;
            expect(next({ ...o, pack: { Coins: 20_000 } })).toMatchObject({ name: 'rune-walk', to: store.at });
        }
        const bare = { [`${AUBURY.title}/Earth rune`]: { count: 5, ago: 900 } };
        expect(next({ bank: { 'Earth rune': 0 }, shelf: bare, pack: { Coins: 20_000 } })).toMatchObject({
            to: GUILD.at,
        });
    });

    test('never with a task on, in a fight, in Zanaris, or before the bank was seen', () => {
        expect(errand({ ...LOW, task: TASK })).toBe(false);
        expect(errand({ ...LOW, hit: true })).toBe(false);
        expect(errand({ ...LOW, at: { x: 3212, z: 9551 } })).toBe(false);
        expect(errand({ ...LOW, bank: null })).toBe(false);
    });

    test('not to the Guild under the Magic level of its door', () => {
        expect(errand({ ...LOW, magic: 65 })).toBe(false);
    });

    test("the later legs' coins and the block's own stay: what is over buys, too few make no trip", () => {
        const bank = { ...LOW.bank, Coins: KEPT + 10_000 };
        expect(next({ ...LOW, bank }).withdraw![0]!.count).toBe(41 * 240);
        expect(next({ ...LOW, bank, keep: 5_000 }).withdraw![0]!.count).toBe(20 * 240);
        expect(errand({ ...LOW, bank, keep: 9_000 })).toBe(false);
        expect(errand({ ...LOW, bank: { ...bank, Coins: 0 } })).toBe(false);
    });

    test('the spear not owned yet keeps its price on an emptied shelf, while the coins could pay it', () => {
        expect(errand(poor(40_000))).toBe(false);
        expect(next(poor(KEPT + 32_519 + 2_400)).withdraw![0]!.count).toBe(10 * 240);
        expect(next(poor(KEPT + 10_000)).withdraw![0]!.count).toBe(41 * 240);
    });

    test('gear that is owned keeps no coins back: UberBot3 stood with 17,000 and bought no Laws', () => {
        const gear = { Earmuffs: 1, 'Nose peg': 1, 'Mirror shield': 1, 'Bag of salt': 70 };
        const bank = { ...LOW.bank, ...gear, Coins: 12_000 };
        expect(next({ ...LOW, bank }).withdraw![0]!.count).toBe(Math.floor((12_000 - FARE_COINS) / 240) * 240);
        expect(errand({ ...LOW, bank: { ...LOW.bank, Coins: 12_000 } })).toBe(false);
    });

    test('a pack with no slot for the rune goes by the bank first, at the counter too, and twice in vain is enough', () => {
        // 23 Lobsters, the gem, the staff, the coins and two other runes
        const full: At = {
            bank: { 'Law rune': 0 },
            pack: { Lobster: 23, 'Air rune': 100, 'Earth rune': 20, Coins: 30_000 },
        };
        expect(states(full).inventory).toHaveLength(28);
        for (const at of [LUMBRIDGE, GUILD.at]) {
            expect(next({ ...full, at })).toMatchObject({
                name: 'rune-coins',
                area: { x: 2613, z: 3092 },
                withdraw: [],
            });
            // a stack of it needs none
            const held = { ...full.pack, Lobster: 22, 'Law rune': 2 };
            expect(next({ ...full, at, pack: held }).name).toBe(at === LUMBRIDGE ? 'rune-walk' : 'rune-buy');
        }
        const done = { status: 'done', inventoryDelta: {} } as never;
        expect(runeCounts(GUILD, done, view({ ...full, at: GUILD.at }))).toEqual([]);
        const coins = chaeldar.phases.find(p => p.name === 'rune-coins')!;
        expect(coins.counts!(done, view(full))).toEqual([RUNE_TRIP_LOST]);
        expect(errand({ ...full, counted: [RUNE_TRIP_LOST, RUNE_TRIP_LOST] })).toBe(false);
        expect(coins.counts!(done, view({ ...full, pack: { ...full.pack, Lobster: 5 } }))).toEqual([]);
    });

    test('a shelf seen bare lately is left alone, one seen long ago or with some on it is not', () => {
        expect(errand({ ...LOW, shelf: law({ count: 0, ago: 500 }) })).toBe(false);
        expect(errand({ ...LOW, shelf: law({ count: 0, ago: SHELF_BACK_TICKS - 1, each: Infinity }) })).toBe(false);
        expect(errand({ ...LOW, shelf: law({ count: 0, ago: SHELF_BACK_TICKS, each: Infinity }) })).toBe(true);
        expect(errand({ ...LOW, shelf: law({ count: 6, ago: 500 }) })).toBe(true);
    });

    test('each visit after the first that found the shelf short doubles the wait, over a restart too', () => {
        const key = shortKey('Law rune');
        const after = (visits: number, ago: number) =>
            errand({ ...LOW, shelf: law({ count: 0, ago }), counted: Array(visits).fill(key) });
        for (const [visits, wait] of [
            [1, 12_000],
            [2, 24_000],
            [3, 48_000],
        ] as const) {
            expect(after(visits, wait - 1)).toBe(false);
            expect(after(visits, wait)).toBe(true);
        }
        expect(chaeldar.keptCounts).toEqual(expect.arrayContaining([key, RUNE_COINS_TAKEN]));
        const done = { status: 'done', inventoryDelta: {} } as never;
        const at = GUILD.at;
        expect(runeCounts(GUILD, done, view({ ...LOW, at, shelf: law({ count: 0 }) }))).toEqual([key]);
        expect(runeCounts(GUILD, done, view({ ...LOW, at, shelf: law({ count: 1_400 }) }))).toEqual([
            bareKey('Law rune'),
        ]);
    });

    test('a full shelf that gave none, or two trips that failed, and the run makes no other', () => {
        expect(errand({ ...LOW, counted: [bareKey('Law rune')] })).toBe(false);
        expect(errand({ ...LOW, counted: [RUNE_TRIP_LOST] })).toBe(true);
        const v = view(LOW);
        const twice = { ...v, count: (n: string) => (n === RUNE_TRIP_LOST ? 2 : 0) };
        expect(chaeldar.phases.find(p => p.name === 'rune-coins')!.when!(twice)).toBe(false);
    });

    test('killed in the middle, a new process goes on with what is left of the errand', () => {
        // with the coins taken; after the purchase, on what the pack then holds
        expect(next({ ...LOW, pack: { ...LOW.pack, Coins: 52 * 240 }, at: { x: 2613, z: 3092 } }).name).toBe(
            'rune-walk',
        );
        expect(errand({ ...LOW, pack: { 'Law rune': 55, 'Air rune': 100 }, at: GUILD.at })).toBe(false);
        // half of it bought as the kill came: enough to go on with
        expect(errand({ ...LOW, pack: { 'Law rune': 29, 'Air rune': 100 }, at: GUILD.at })).toBe(false);
    });
});

test('what a trip leaves over the pack’s share goes to the bank with the next restock', () => {
    const v = view({ pack: { 'Law rune': 54, 'Air rune': 160, Coins: 9_000 }, counted: [RUNE_COINS_TAKEN] });
    expect(spareRunes(v)).toEqual([
        { item: 'Law rune', count: 24 },
        { item: 'Coins', count: 7_500 },
    ]);
    // coins it did not take are not its to bank
    expect(spareRunes(view({ pack: { 'Law rune': 30, Coins: 9_000 } }))).toEqual([]);
});

/** A counter whose units others buy as they come back. */
class Drained extends CounterDriver {
    protected override refill(): void {}
}
describe('the purchase, played at the Guild’s counter', () => {
    const DONE = "You've completed your task, return to a Slayer Master.";
    async function play(left: (stock: number) => number, coins = 40_000, held = 9) {
        const start = world(states({ ...LOW, at: GUILD.at, pack: { ...LOW.pack, 'Law rune': held } })).message(DONE);
        const counter = counterOf({ npc: GUILD.npc, buy: [{ item: 'Law rune', count: 1 }] });
        const driver = new Drained(GUILD.at, counter, left, coins, start);
        const plan = definePlan({
            name: 'test-plan',
            description: 'the errand, then whatever comes after it',
            phases: chaeldar.phases.map(p => (p.name.startsWith('rune-') ? p : { ...p, when: () => false })),
        });
        const r = await simulatePlan(plan, {
            driver,
            bank: new Map(Object.entries({ ...PLENTY, 'Law rune': 0, Coins: 0, 'Leaf-bladed spear': 1 })),
        });
        const count = (n: string) => driver.state().inventory.find(i => i.name === n)?.count ?? 0;
        return {
            runs: r.runs.map(x => `${x.phase} ${x.result.status}`),
            laws: count('Law rune'),
            coins: count('Coins'),
            ticks: driver.state().tick - start.build().tick,
        };
    }

    test('a full shelf gives what the block still takes', async () => {
        const r = await play(stock => stock);
        expect(r.runs).toEqual(['rune-buy done']);
        expect(r.laws).toBe(61);
        expect(r.coins).toBeGreaterThan(KEPT);
    });

    test('a bare shelf: one visit, not a tick waited for more, no second one, the coins kept', async () => {
        const r = await play(() => 0);
        expect(r).toEqual({ runs: ['rune-buy done'], laws: 9, coins: 40_000, ticks: 3 });
    });

    test('part-sold and dear: what there is, at the price of an emptied shelf, and no second visit', async () => {
        const r = await play(() => 15);
        expect(r.runs).toEqual(['rune-buy done']);
        expect(r.laws).toBe(24);
        expect(r.coins).toBeGreaterThanOrEqual(40_000 - 15 * 240);
        expect(r.coins).toBeLessThan(40_000 - 15 * 200);
    });

    test('filled past its own stock by other players: left there, one visit; the shop task waits once for a surplus of one', async () => {
        // An Iron Man may not buy under the normal price (lib/shop-stock.ts buyRefusal); 300 ticks is the most any shop waits.
        for (const [over, most] of [
            [400, 5],
            [5, 5],
            [1, 310],
        ] as const) {
            forgetSurplusWaits();
            const { ticks, ...r } = await play(stock => stock + over);
            expect(r).toEqual({ runs: ['rune-buy done'], laws: 9, coins: 40_000 });
            expect(ticks, `${over} over`).toBeLessThanOrEqual(most);
        }
    });

    test('few coins: the block’s own are not touched', async () => {
        const r = await play(() => 60, KEPT + 2_400);
        expect(r.runs[0]).toBe('rune-buy done');
        expect(r.laws).toBeGreaterThanOrEqual(9 + 10);
        expect(r.coins).toBeGreaterThanOrEqual(KEPT);
    });
});
