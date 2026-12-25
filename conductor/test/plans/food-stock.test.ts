// food-stock: the cooked-fish count is a parameter, checked against the bank.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FISH, foodOf, PLAIN_FOOD } from '../../lib/food';
import { pattern } from '../../lib/intents';
import type { PlanView } from '../../lib/plan';
import { type LogEvent, parseEvents } from '../../lib/run-logs';
import { check } from '../../lib/run-watchdog';
import type { TaskResult } from '../../lib/task';
import catherbyFallback from '../../plans/catherby-shark-fallback';
import fly85 from '../../plans/fly-85';
import { kebabStock } from '../../plans/kebab-stock';
import { withBareShops } from '../bare-shops';
import { simulatePlan } from '../simulate';
import { world } from '../world';
import ghastFood from '../../plans/ghast-food';
import goutweedFood from '../../plans/goutweed-food';
import harpoon99 from '../../plans/harpoon-99';
import yardFood from '../../plans/yard-food';
import defaultPlan, { foodStock } from '../../plans/food-stock';
import { HEALS } from '../../plans/lost-city';
import slayerFood, { slayerKebabs } from '../../plans/slayer-food';

type Bank = { withdraw?: { item: string; fillTo?: { items: string[]; count: number } }[] };

const view = (o: {
    shark?: number;
    sword?: number;
    bank?: Record<string, number>;
    cooking?: number;
    fishing?: number;
    inv?: Record<string, number>;
    runs?: Record<string, number>;
}): PlanView => {
    const inv = o.inv ?? {};
    const count = (n: string | RegExp) =>
        Object.entries(inv).reduce(
            (s, [k, c]) => s + (typeof n === 'string' ? (k === n ? c : 0) : n.test(k) ? c : 0),
            0,
        );
    return {
        floor: 0,
        state: { player: { worldX: 2815, worldZ: 3441, combatLevel: 100 } },
        level: (s: string) => (s === 'Fishing' ? (o.fishing ?? o.cooking ?? 99) : (o.cooking ?? 99)),
        inv: count,
        questDone: () => true,
        bank: (n: string) => (n === 'Shark' ? (o.shark ?? 0) : n === 'Swordfish' ? (o.sword ?? 0) : (o.bank?.[n] ?? 0)),
        runs: (n: string) => o.runs?.[n] ?? 0,
        within: () => true,
        full: false,
    } as unknown as PlanView;
};
const names = (p: ReturnType<typeof foodStock>, v: PlanView) =>
    p.phases.filter(ph => !ph.when || ph.when(v)).map(ph => ph.name);

/** The phases chosen with the bot at that x. */
const chosenAt = (x: number, o: Parameters<typeof view>[0] = {}) =>
    names(foodStock(3000), { ...view(o), x } as PlanView);

describe('food-stock', () => {
    const plan = foodStock(3000);
    const noHarpoon = (fishing: number, runs: Record<string, number> = {}, inv: Record<string, number> = {}) =>
        names(
            plan,
            view({ fishing, runs: { prep: 1, 'buy-harpoon': 1, ...runs }, inv: { Coins: 90, Knife: 1, ...inv } }),
        );
    test('a start east of White Wolf Mountain takes banked fish for the walk, once', () => {
        expect(chosenAt(3269)).toContain('walk-food');
        expect(chosenAt(3269, { inv: { Salmon: 10 } })).not.toContain('walk-food');
        expect(chosenAt(3269, { runs: { 'walk-food': 1 } })).not.toContain('walk-food');
        expect(chosenAt(2656)).not.toContain('walk-food');
    });
    test('a further goal keeps it fishing until met', () => {
        const levels = foodStock(100, 'x', undefined, 'fish', { what: 'w', met: v => v.level('Fishing') >= 99 });
        expect(levels.until!(view({ shark: 100, cooking: 90 }))).toBe(false);
        expect(levels.until!(view({ shark: 100 }))).toBe(true);
    });
    test('default is 2,400 HP of the fish that Lost City eats, no Salmon', () => {
        expect(defaultPlan.until!(view({ sword: 100, bank: { Tuna: 99, Salmon: 200 } }))).toBe(false);
        expect(defaultPlan.until!(view({ sword: 100, bank: { Tuna: 100 } }))).toBe(true);
    });
    test('until counts the HP banked and needs the pack emptied of cooked fish', () => {
        expect(plan.until!(view({ shark: 149, bank: { Tuna: 1 } }))).toBe(false);
        expect(plan.until!(view({ shark: 150 }))).toBe(true);
        expect(plan.until!(view({ shark: 150, inv: { Tuna: 3 } }))).toBe(false);
        expect(plan.until!(view({}))).toBe(false);
    });
    test('raw fish the bank holds is taken out to cook before any is caught', () => {
        const done = { prep: 1 };
        const bank = { 'Raw tuna': 72 };
        expect(names(plan, view({ runs: done, bank, inv: { Harpoon: 1 } }))).toEqual(['raw', 'fishing']);
        expect(names(plan, view({ runs: done, bank, cooking: 20, inv: { Harpoon: 1, Knife: 1 } }))).toEqual([
            'fishing',
        ]);
        expect(names(plan, view({ runs: done, bank, shark: 200, inv: { Harpoon: 1 } }))).toEqual(['fishing']);
    });
    test('only raw fish the level cooks is withdrawn', () => {
        const raw = plan.phases.find(p => p.name === 'raw')!;
        const v = view({ cooking: 60, bank: { 'Raw shark': 40, 'Raw tuna': 10 } });
        const params = (raw.params as (v: PlanView) => { withdraw: { item: string }[] })(v);
        const items = params.withdraw.map(w => w.item);
        expect(items).toContain('Raw tuna');
        expect(items).not.toContain('Raw shark');
    });
    test('phase choice: cook raw, bank cooked, else fish', () => {
        const done = { prep: 1 };
        const beat = { Knife: 1, Logs: 3 };
        expect(names(plan, view({ runs: done, inv: { ...beat, Harpoon: 1, 'Raw shark': 20 } }))).toEqual([
            'cook-shark',
            'fishing',
        ]);
        expect(names(plan, view({ runs: done, inv: { ...beat, Harpoon: 1, Shark: 20 } }))).toEqual([
            'bank-cooked',
            'fishing',
        ]);
        expect(names(plan, view({ runs: done, inv: { ...beat, Harpoon: 1 } }))).toEqual(['fishing']);
        expect(names(plan, view({ runs: done, inv: { ...beat, Harpoon: 1, Shark: 5, 'Raw shark': 5 } }))).toEqual([
            'cook-shark',
            'fishing',
        ]);
    });
    test('for tick3 it takes the knife spawn when it holds none', () => {
        const done = { prep: 1 };
        expect(names(plan, view({ runs: done, inv: { Harpoon: 1 } }))).toEqual(['get-knife', 'fishing']);
        expect(names(plan, view({ runs: done, inv: { Harpoon: 1, Knife: 1 } }))).toEqual(['fishing']);
    });
    test('the knife and logs are topped up: a trip that kept some takes no more than it is short', () => {
        for (const p of [plan, catherbyFallback]) {
            const takes = p.phases.flatMap(ph => (ph.task.name === 'bank' ? ((ph.params as Bank).withdraw ?? []) : []));
            const beat = takes.filter(t => t.item === 'Knife' || t.item === 'Logs');
            expect(beat.length).toBeGreaterThan(0);
            for (const t of beat) expect(t.fillTo).toEqual({ items: [t.item], count: t.item === 'Knife' ? 1 : 3 });
        }
    });
    test('only failed log chops count against restocking', () => {
        const logs = fly85.phases.find(ph => ph.name === 'beat-logs')!;
        const counted = (status: string) => logs.counts!({ status } as TaskResult, view({}));
        expect(counted('done')).toEqual([]);
        expect(counted('failed')).toEqual(['beat-logs-failed']);
    });
    describe('Harry has no Harpoon', () => {
        test('his lobsters are caught at once, whatever the level', () => {
            for (const fishing of [40, 67, 68, 99]) {
                expect(noHarpoon(fishing)).toEqual(['buy-pot']);
                expect(noHarpoon(fishing, {}, { 'Lobster pot': 1 })).toEqual(['cage']);
            }
            expect(noHarpoon(68, {}, { Harpoon: 1 })).toEqual(['fishing']);
            expect(noHarpoon(39)).toEqual([]);
        });
        // [Fishing, the counters asked at, what the wait logged out is for]
        test.each([
            [38, ['buy-harpoon'], ['Harpoon']],
            [45, ['buy-harpoon', 'buy-pot'], ['Lobster pot']],
            [70, ['buy-harpoon', 'buy-pot'], ['Lobster pot']],
        ])(
            'at Fishing %i with nothing for that level it ends for want of it, at his counter',
            async (fishing, asks, lacks) => {
                const w = world().player({ at: { x: 2815, z: 3441 }, combatLevel: 60 }); // by the bank: a stub walks nowhere
                const state = w.skill('Fishing', fishing).inv('Coins', 90).inv('Knife', 1).build();
                const { result, ran, asked } = await withBareShops(plan, state, { bank: new Map([['Coins', 500]]) });
                expect(asked).toEqual(asks);
                expect(ran.at(-1)).toBe(asks.at(-1)!);
                expect(result.soldOut?.map(l => l.item)).toEqual(lacks);
                expect(result.atCounter).toBe(true);
                expect(result.deadEnd).toBeUndefined();
            },
        );
        test('he is asked again after a load', () => {
            const o = { 'Lobster pot': 1 };
            expect(noHarpoon(50, {}, o)).not.toContain('buy-harpoon');
            expect(noHarpoon(50, { 'bank-cooked': 1 }, o)).toContain('buy-harpoon');
        });
        test('sharks are asked of the fishing only at their level', () => {
            const p = plan.phases.at(-1)!.params as (v: PlanView) => { fallback?: string };
            expect([75, 76].map(fishing => p(view({ fishing })).fallback)).toEqual([undefined, 'shark']);
        });
    });
    test('first run banks to get the harpoon, then buys one if the bank had none', () => {
        expect(names(plan, view({}))).toContain('prep');
        expect(names(plan, view({ runs: { prep: 1 }, inv: { Coins: 500 } }))).toContain('buy-harpoon');
    });
});

const slayerView = (tuna: number, kebabs = 0) =>
    ({
        ...view({ bank: { Tuna: tuna, Trout: 31, Kebab: kebabs } }),
        state: { player: { combatLevel: 100 }, skills: [] },
        level: () => 1,
    }) as unknown as PlanView;

describe('slayer-food', () => {
    test('buys kebabs for the HP the banked fish do not heal', () => {
        expect(slayerFood.until!(slayerView(359))).toBe(true);
        // 240 Tuna and 31 Trout heal 2,617, 217 over the goutweed share: 1,183 of the block's 1,400 HP are bought
        expect(slayerKebabs(slayerView(240))).toBe(110);
        expect(slayerFood.until!(slayerView(240, 109))).toBe(false);
        expect(slayerFood.until!(slayerView(240, 110))).toBe(true);
    });
});

const purse = (bank: Record<string, number> | undefined, inv: Record<string, number> = {}) =>
    ({ inv: (n: string) => inv[n] ?? 0, bank: (n: string) => bank && (bank[n] ?? 0) }) as unknown as PlanView;

const runKebabStock = (coins: number) =>
    simulatePlan(kebabStock(5), {
        timeline: [
            world()
                .bank([{ name: 'Coins', count: coins, id: 995 }])
                .build(),
        ],
    });

describe('kebab-stock coins', () => {
    const NEED = 'coins for the kebabs left';
    const holds = (v: PlanView) => kebabStock(10).requires![NEED]!(v);
    test('counts pack and bank coins against the kebabs still to buy; an unseen bank counts as enough', () => {
        expect(holds(purse(undefined))).toBe(true);
        expect(holds(purse({ Coins: 9 }))).toBe(false);
        expect(holds(purse({ Coins: 10 }))).toBe(true);
        // stays true as kebabs are bought, and once more than the target is banked
        expect(holds(purse({ Coins: 2, Kebab: 3 }, { Coins: 1, Kebab: 4 }))).toBe(true);
        expect(holds(purse({ Kebab: 50 }))).toBe(true);
        expect(kebabStock(() => 4).requires![NEED]!(purse({ Coins: 4 }))).toBe(true);
    });

    test('a short purse ends the plan naming the coins; enough of them runs a phase', async () => {
        const short = await runKebabStock(2);
        expect(short.result).toMatchObject({ status: 'failed', reason: `plan requires ${NEED}` });
        expect(short.events.filter(e => e.type === 'select')).toHaveLength(0);
        const enough = await runKebabStock(5);
        expect(enough.result.reason).not.toContain('plan requires');
        expect(enough.events.some(e => e.type === 'select' && e.phase === 'bank')).toBe(true);
    });
});

type Fish = Record<string, number>;
const holding = (bank: Fish) => view({ bank, sword: bank.Swordfish ?? 0, shark: bank.Shark ?? 0 });
const banked = (bank: Fish) =>
    [defaultPlan, yardFood, ghastFood, goutweedFood, harpoon99].map(p => p.progress!(holding(bank)));

describe('a stock that grows is no loop', () => {
    /** goutweed-food on the public server (2026-12-24): four loads fished, cooked and banked, and the loop that was said of them. */
    const played = parseEvents(readFileSync(join(import.meta.dir, '../fixtures/food-loop.ndjson'), 'utf8'));
    const now = played.at(-1)!.t;
    const signals = (events: LogEvent[]) => check({ events, now }).map(f => f.signal);
    /** The run's selections with the progress the plan declares now, of the bank as `of` has it. */
    const declared = (of: (bank: Fish) => Fish) =>
        played.map(e =>
            e.type === 'select' ? { ...e, progress: goutweedFood.progress!(holding(of(e.bank as Fish))) } : e,
        );
    test('as recorded, by the reads of its goal, it was one', () => expect(signals(played)).toEqual(['loop']));
    test('by the food that is banked it is none, and with a bank that stands still it is', () => {
        expect(signals(declared(bank => bank))).toEqual([]);
        const first = played.find(e => e.type === 'select')!.bank as Fish;
        expect(signals(declared(() => first))).toEqual(['loop']);
    });
    test('every plan made of it says what its own goal counts', () => {
        expect(banked({ Tuna: 3, Swordfish: 2 })).toEqual([58, 58, 58, 58, 58]);
        // the hunt and the goutweed trips eat no Trout, and the quests none either
        expect(banked({ Trout: 10 })).toEqual([0, 70, 0, 0, 0]);
    });
    test('the stock for the quests counts the fish that their kits take: with it full none is short of food', () => {
        // 300 Tuna and no Swordfish: the stock was met, and the Knight's Sword never played (FixRead, 2026-12-25)
        for (const kind of FISH.filter(f => banked({ [f]: 20 })[0] !== 0))
            for (const food of [PLAIN_FOOD, foodOf(HEALS)]) expect(pattern(food).test(kind)).toBe(true);
    });
});
