// knight-coins: the coin target is a parameter, checked against banked plus carried coins.
import { leastFood } from '../../lib/food';
import { describe, expect, test } from 'bun:test';
import { bankMemory } from '../../lib/bank-memory';
import type { PlanView } from '../../lib/plan';
import { KNIGHT_AREA } from '../../plans/lib/knights';
import opening, { OPENING_COINS } from '../../plans/knight-coins-opening';
import defaultPlan, { IRONMAN_COINS, knightCoins } from '../../plans/knight-coins';
import rcPlan, { rcCoins } from '../../plans/knight-coins-rc';
import { routeView } from '../../lib/route-view';
import { world } from '../world';

const view = (o: { bank?: number; coins?: number; food?: number; x?: number; upTo?: number }): PlanView =>
    ({
        floor: 0,
        state: { player: { worldX: o.x ?? 2659, worldZ: 3308, combatLevel: 100 }, inventory: [] },
        inv: (n: unknown) => (n === 'Coins' ? (o.coins ?? 0) : n instanceof RegExp ? (o.food ?? 0) : 0),
        bank: (n: string) => (n === 'Coins' && o.bank !== undefined ? o.bank : undefined),
        runs: () => 0,
        level: () => 1,
        worn: () => 0,
        purse: { need: 0, keep: 0, ...(o.upTo !== undefined && { upTo: o.upTo }) },
    }) as unknown as PlanView;
const names = (p: ReturnType<typeof knightCoins>, v: PlanView) =>
    p.phases.filter(ph => !ph.when || ph.when(v)).map(ph => ph.name);
const thieving = (p: ReturnType<typeof knightCoins>) => p.phases.find(ph => ph.task.name === 'thieving')!;

/** No food, standing at (x, z). */
const at = (x: number, z: number) =>
    ({ ...view({ food: 0, x }), state: { player: { worldX: x, worldZ: z }, inventory: [] } }) as unknown as PlanView;

const upstairs = (x: number, z: number) => ({ ...at(x, z), floor: 1 }) as unknown as PlanView;

/** The phases that apply with five Yew longbows of that obj id in the bank, and all it takes to alch them. */
const banking = (id: number) => {
    const memory = bankMemory();
    memory.observe(
        world()
            .bank([{ name: 'Yew longbow', count: 5, id }])
            .build(),
    );
    const bank = new Map([...memory.counts()!, ['Coins', 10], ['Nature rune', 50]]);
    const v = { ...view({ food: 5 }), level: () => 60, bank: (n: string) => bank.get(n) ?? 0 };
    return names(knightCoins(190_000), { ...v, worn: () => 1 } as unknown as PlanView);
};

describe('knight-coins target', () => {
    const plan = knightCoins(190_000);
    test("the default export is the fresh route's IRONMAN_COINS", () => {
        expect(defaultPlan.until!(view({ bank: IRONMAN_COINS }))).toBe(true);
        expect(defaultPlan.until!(view({ bank: IRONMAN_COINS - 1 }))).toBe(false);
    });
    test('before the bank has been seen it is opened, so banked coins count before any thieving', () => {
        expect(names(plan, view({ food: 5 }))[0]).toBe('check-bank');
        expect(names(plan, view({ bank: 0, food: 5 }))).not.toContain('check-bank');
    });
    test('from Seers or Catherby it walks to Ardougne; only Karamja sails', () => {
        expect(names(plan, at(2721, 3490))).toEqual(['to-ardougne']);
        expect(names(plan, at(2809, 3441))).toEqual(['to-ardougne']);
        expect(names(plan, at(2954, 3147))).toEqual(['sail-to-ardougne']);
    });
    test('upstairs it walks to Ardougne, and only the ship is left by its gangplank', () => {
        // the rune shop in Yanille, where the leg before it ends
        expect(names(plan, upstairs(2595, 3088))).toEqual(['to-ardougne']);
        expect(names(plan, upstairs(2683, 3268))).toEqual(['disembark']);
    });
    test('until reads only banked coins', () => {
        expect(plan.until!(view({ bank: 189_999, coins: 50_000 }))).toBe(false);
        expect(plan.until!(view({ bank: 190_000 }))).toBe(true);
        expect(plan.until!(view({}))).toBe(false);
    });
    test('thieving runs while banked plus carried is under target, and its until ends it at target', () => {
        const t = thieving(plan);
        expect(names(plan, view({ bank: 100_000, coins: 50_000, food: 5 }))).toEqual(['thieving']);
        expect(t.until!(view({ bank: 100_000, coins: 89_999, food: 5 }))).toBe(false);
        expect(t.until!(view({ bank: 100_000, coins: 90_000, food: 5 }))).toBe(true);
        expect(t.until!(view({ bank: 0, coins: 0, food: 0 }))).toBe(true);
    });
    test('at target with the coins still carried, the bank phase runs and thieving does not', () => {
        const v = view({ bank: 100_000, coins: 90_000, food: 5 });
        expect(names(plan, v)).toEqual(['bank-coins']);
        expect(plan.until!(v)).toBe(false);
    });
    test('banked Yew longbows are fetched to alch, and unstrung ones are none', () => {
        expect(banking(855)).toContain('take-alchs');
        expect(banking(66)).not.toContain('take-alchs');
    });
    test("played for another leg's coins it ends at their sum, never above its own", () => {
        const until = thieving(plan).until!;
        expect(until(view({ bank: 0, coins: 7_600, upTo: 7_600, food: 5 }))).toBe(true);
        expect(until(view({ bank: 0, coins: 7_500, upTo: 7_600, food: 5 }))).toBe(false);
        expect(until(view({ bank: 0, coins: 190_100, upTo: 500_000, food: 5 }))).toBe(true);
    });
    test('restock still runs when food is out and under target', () => {
        expect(names(plan, view({ bank: 10, coins: 100, food: 0 }))).toContain('restock');
    });
});

const carrying = (o: { bank: number; coins: number; bread?: number; looks?: number; free?: number }) =>
    ({
        ...view({ ...o, food: 5 }),
        coins: o.coins,
        free: o.free ?? 1,
        robbed: () => false,
        bank: (n: string) => ({ Coins: o.bank, Bread: o.bread ?? 0 })[n] ?? 0,
        runs: (n: string) => (n === 'bread' ? (o.looks ?? 0) : 0),
    }) as unknown as PlanView;
const firstPick = (v: PlanView) => names(opening, v)[0];

describe("knight-coins-opening: a loaf for Merlin's Crystal", () => {
    test('it picks for the loaf on top, buys it, then banks the coins', () => {
        const t = thieving(opening);
        expect(t.until!(carrying({ bank: 0, coins: OPENING_COINS }))).toBe(false);
        expect(t.until!(carrying({ bank: 0, coins: OPENING_COINS + 20 }))).toBe(true);
        expect(firstPick(carrying({ bank: 0, coins: OPENING_COINS + 20 }))).toBe('bread');
        expect(firstPick(carrying({ bank: 0, coins: OPENING_COINS + 8, looks: 1 }))).toBe('bank-coins');
    });
    test('a loaf owned, a full pack or an empty stall holds nothing up', () => {
        expect(thieving(opening).until!(carrying({ bank: 0, coins: OPENING_COINS, bread: 1 }))).toBe(true);
        expect(firstPick(carrying({ bank: 0, coins: OPENING_COINS + 20, bread: 1 }))).toBe('bank-coins');
        expect(firstPick(carrying({ bank: 0, coins: OPENING_COINS + 20, free: 0 }))).toBe('bank-coins');
        expect(firstPick(carrying({ bank: 0, coins: OPENING_COINS + 20, looks: 1 }))).toBe('bank-coins');
    });
    test('the part 5 plan buys none', () => {
        expect(defaultPlan.phases.map(p => p.name)).not.toContain('bread');
    });
});

describe('knight-coins: whatever fish the bank holds', () => {
    test('restock runs on any of them and takes the weakest first, leaving the strong ones for the fights', () => {
        const restock = defaultPlan.phases.find(p => p.name === 'restock')!;
        const v = {
            ...view({ food: 0 }),
            bank: (n: string) => (n === 'Shark' ? 50 : 0),
            questDone: () => true,
        } as unknown as PlanView;
        expect(restock.when!(v)).toBe(true);
        const params = typeof restock.params === 'function' ? restock.params(v) : restock.params;
        expect(params).toMatchObject({ withdraw: [{ fill: leastFood(), count: 27 }] });
    });
});

describe('knight-coins: alchs in the stuns', () => {
    const NOTES = { id: 856, name: 'Yew longbow', count: 200, slot: 0 };
    const RUNES = { id: 561, name: 'Nature rune', count: 200, slot: 1 };
    const stock = (o: {
        bank?: Record<string, number>;
        worn?: boolean;
        pack?: object[];
        magic?: number;
        food?: number;
    }) =>
        ({
            ...view({ food: o.food ?? 5 }),
            state: { player: { worldX: 2659, worldZ: 3308, combatLevel: 100 }, inventory: o.pack ?? [] },
            bank: (n: string) => ({ Coins: 0, ...o.bank })[n] ?? 0,
            inv: (n: unknown) =>
                n instanceof RegExp
                    ? (o.food ?? 5)
                    : ((o.pack ?? []) as (typeof NOTES)[]).filter(i => i.name === n).reduce((a, i) => a + i.count, 0),
            worn: () => (o.worn ? 1 : 0),
            full: (o.pack?.length ?? 0) >= 28,
            level: () => o.magic ?? 70,
            questDone: () => true,
        }) as unknown as PlanView;
    const plan = knightCoins(190_000);
    const banked = { 'Yew longbow': 200, 'Nature rune': 500, 'Staff of fire': 1 };
    const paramsOf = (name: string, v: PlanView) => {
        const p = plan.phases.find(ph => ph.name === name)!.params;
        return (typeof p === 'function' ? p(v) : p) as Record<string, unknown>;
    };

    test('the staff is put on, then the bows come as notes with a Nature rune each, before the thieving', () => {
        expect(names(plan, stock({ bank: banked }))[0]).toBe('take-staff');
        const v = stock({ bank: banked, worn: true });
        expect(names(plan, v)[0]).toBe('take-alchs');
        const p = paramsOf('take-alchs', v);
        expect(p.asNotes).toBe(true);
        expect(p.withdraw).toEqual([
            { item: 'Yew longbow', count: 10_000, upTo: true, ids: [855] },
            { item: 'Iron platebody', count: 10_000, upTo: true, ids: [1115] },
            { item: 'Nature rune', count: 200, upTo: true },
        ]);
    });

    test('without the Magic, the runes, the staff or anything to alch it goes straight to the knights', () => {
        const { 'Nature rune': _n, ...noRunes } = banked;
        const { 'Staff of fire': _s, ...noStaff } = banked;
        const { 'Yew longbow': _b, ...noBows } = banked;
        for (const v of [
            stock({ bank: banked, magic: 54 }),
            ...[noRunes, noStaff, noBows].map(bank => stock({ bank })),
        ])
            expect(names(plan, v)[0]).toBe('thieving');
    });

    test('a pack full of fish is banked with everything else, leaving room for the runes and coins', () => {
        for (const held of [27, 28]) {
            const pack = Array.from({ length: held }, (_, slot) => ({ id: 373, name: 'Swordfish', count: 1, slot }));
            const full = { bank: banked, pack, food: held };
            const first = stock(full);
            // With 28 and no Coins stack the pack is cleared first, and the fish must be among what goes.
            expect(names(plan, first)[0]).toBe(held === 28 ? 'clear-pack' : 'take-staff');
            if (held === 28) expect(paramsOf('clear-pack', first).depositAllExcept).not.toContain('Swordfish');
            expect(paramsOf('take-staff', first).depositAllExcept).toEqual([]);
            expect(paramsOf('take-alchs', stock({ ...full, worn: true })).depositAllExcept).toEqual([]);
        }
    });

    test('a restock keeps the notes and runes, and leaves their slots and one for the coins', () => {
        const v = stock({ worn: true, pack: [NOTES, RUNES], food: 0, bank: { Swordfish: 100 } });
        const p = paramsOf('restock', v) as { depositAllExcept: string[]; withdraw: { count: number }[] };
        expect(p.depositAllExcept).toContain('Yew longbow');
        expect(p.depositAllExcept).toContain('Nature rune');
        expect(p.withdraw[0]!.count).toBe(25);
    });
});

describe('the knights area', () => {
    test('holds the 15 tiles each of the four knights wanders from his spawn', () => {
        for (const [x, z] of [
            [2652, 3318],
            [2653, 3300],
            [2669, 3298],
            [2671, 3313],
        ] as const)
            for (const [dx, dz] of [
                [15, 0],
                [-15, 0],
                [0, 15],
                [0, -15],
            ] as const)
                expect(Math.hypot(x + dx - KNIGHT_AREA.x, z + dz - KNIGHT_AREA.z)).toBeLessThanOrEqual(
                    KNIGHT_AREA.radius,
                );
    });
});

const purse = (coins: number, keep: number) =>
    routeView(
        world()
            .skill('Runecraft', 1, 0)
            .skill('Herblore', 99, 13_034_431)
            .player({ at: { x: 2659, z: 3308 } })
            .build(),
        new Map([
            ['Coins', coins],
            ['Law rune', 5_000],
        ]),
        { need: 0, keep },
    );

describe("the Runecraft runes' coins", () => {
    test('only what the runes and the later legs are short of is stolen, and a little over', () => {
        const cost = rcCoins(purse(0, 0));
        expect(cost).toBeGreaterThan(0);
        expect(rcCoins(purse(0, 5_620))).toBe(cost + 5_620);
        const done = (coins: number) => rcPlan.until!(purse(coins, 5_620));
        expect(done(cost + 5_620)).toBe(false);
        expect(done(cost + 5_620 + 1_000)).toBe(true);
    });
});
