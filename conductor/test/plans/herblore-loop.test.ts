// The Taverley herblore plan: which potion a batch is withdrawn for (Prayer and Fishing from Snape grass beside Attack and
// Super attack from Eye of newt), and when the bot leaves the bank for Snape grass.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { type PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import type { TaskResult } from '../../lib/task';
import loop from '../../plans/herblore-loop';
import bankTask from '../../tasks/bank';
import { HERBS } from '../../tasks/herblore';
import { bankReact } from '../react';
import { simulate } from '../simulate';
import { world } from '../world';

interface Opts {
    inv?: Record<string, number>;
    bank?: Record<string, number>;
    x?: number;
    z?: number;
    free?: number;
    last?: string;
    lastStatus?: 'done' | 'failed';
    herblore?: number;
    /** Obj id of the grimy herbs held (default guam, 199). */
    grimy?: number;
    grassFails?: number;
    foreignUnf?: number;
}
const UNF = 'Unfinished potion';
const AVANTOE_UNF = HERBS.find(h => h.key === 'avantoe')!.unf;
const view = ({
    inv = {},
    bank = {},
    x = 2947,
    z = 3367,
    free = 25,
    last,
    lastStatus = 'done',
    herblore = 93,
    grimy = 199,
    grassFails = 0,
    foreignUnf = 0,
}: Opts): PlanView =>
    ({
        state: {
            player: { worldX: x, worldZ: z, level: 0, combatLevel: 125, combat: { inCombat: false } },
            inventory: Object.entries(inv).map(([name, count]) => ({
                name,
                count,
                id: name === 'Herb' ? grimy : name === UNF ? AVANTOE_UNF : 1,
            })),
            equipment: [],
        },
        inv: (n: string) => inv[n] ?? 0,
        bank: (n: string) => bank[n],
        level: () => herblore,
        free,
        z,
        x,
        runs: () => 1,
        count: (n: string) => (n === 'grass-failed' ? grassFails : n === 'unf-foreign' ? foreignUnf : 0),
        within: (a: { x: number; z: number; radius?: number }) =>
            Math.max(Math.abs(a.x - x), Math.abs(a.z - z)) <= (a.radius ?? 0),
        last: last ? { phase: last, status: lastStatus, reason: '' } : null,
        lastFailed: (...n: string[]) => !!last && lastStatus !== 'done' && (n.length === 0 || n.includes(last)),
    }) as unknown as PlanView;
const names = (v: PlanView) => loop.phases.filter(p => !p.when || p.when(v)).map(p => p.name);
const first = (v: PlanView) => names(v)[0];
const stocked = { 'Vial of water': 30, 'Eye of newt': 30 };
const kit = { Swordfish: 2, Coins: 400 };
const buyOf = (v: PlanView) => {
    const ph = loop.phases.find(p => p.name === 'buy')!;
    return (ph.params as (v: PlanView) => { buy: { item: string; count: number; maxUnitPrice?: number }[] })(v).buy;
};
const batchWithdraw = (name: string, v: PlanView) => {
    const ph = loop.phases.find(p => p.name === name)!;
    return (ph.params as (v: PlanView) => { withdraw: { item: string; count: number }[] })(v).withdraw.map(w => w.item);
};

describe('herblore-loop: the potion choice', () => {
    test('a stock of Avantoe and Ranarr with Snape grass is withdrawn for Prayer and Fishing potions', () => {
        const bank = { Avantoe: 15, 'Ranarr weed': 12, 'Snape grass': 27, ...stocked };
        const v = view({ inv: kit, bank });
        expect(first(v)).toBe('batch-snape');
        expect(batchWithdraw('batch-snape', v)).toEqual(['Avantoe', 'Ranarr weed', 'Vial of water', 'Snape grass']);
    });

    test('the group with the most potions to make goes first, the best potion on a tie', () => {
        const more = { Avantoe: 4, 'Snape grass': 4, 'Irit leaf': 14, 'Guam leaf': 14, ...stocked };
        expect(first(view({ inv: kit, bank: more }))).toBe('batch-newt');
        const tie = { Avantoe: 14, 'Snape grass': 14, 'Irit leaf': 14, ...stocked };
        expect(first(view({ inv: kit, bank: tie }))).toBe('batch-snape');
    });

    test('Avantoe and Ranarr without grass are left banked: the grass bounds the potions, the newts do not', () => {
        const bank = { Avantoe: 30, 'Ranarr weed': 30, 'Guam leaf': 30, ...stocked };
        expect(first(view({ inv: kit, bank }))).toBe('batch-newt');
        const noGrass = { Avantoe: 30, 'Ranarr weed': 30, ...stocked };
        expect(names(view({ inv: kit, bank: noGrass }))).not.toContain('batch-snape');
    });

    test('Ranarr needs Herblore 38 and Avantoe 50 for their potions', () => {
        const bank = { Avantoe: 30, 'Snape grass': 30, ...stocked };
        expect(names(view({ inv: kit, bank, herblore: 49 }))).not.toContain('batch-snape');
        expect(first(view({ inv: kit, bank, herblore: 50 }))).toBe('batch-snape');
    });

    test('a pack holding leaves with their secondary and Vials of water brews', () => {
        expect(first(view({ inv: { Avantoe: 3, 'Snape grass': 3, 'Vial of water': 3 } }))).toBe('brew');
        expect(first(view({ inv: { 'Guam leaf': 3, 'Eye of newt': 3, 'Vial of water': 3 } }))).toBe('brew');
        expect(names(view({ inv: { Avantoe: 3, 'Eye of newt': 3, 'Vial of water': 3 } }))).not.toContain('brew');
    });

    test('grimy herbs in the pack are cleaned before a batch is withdrawn (the batch banks them grimy)', () => {
        const bank = { Avantoe: 30, 'Snape grass': 30, ...stocked };
        const v = view({ inv: { ...kit, Herb: 5 }, bank, free: 20 });
        expect(names(v)).not.toContain('batch-snape');
        expect(first(v)).toBe('clean');
    });

    test('too few Vials of water banked shops before withdrawing; Eye of newt only counts for the newt group', () => {
        const bank = { Avantoe: 30, 'Snape grass': 30, 'Vial of water': 3 };
        expect(first(view({ inv: { Swordfish: 2, Coins: 400 }, bank, free: 28 }))).toBe('buy');
        const grassOnly = { Avantoe: 30, 'Snape grass': 30, 'Vial of water': 30 };
        expect(first(view({ inv: kit, bank: grassOnly }))).toBe('batch-snape');
    });

    test('Jatix sells Eye of newt only for a stock of Irit and Guam leaves; Snape grass potions take 26 Vials', () => {
        const snape = { Avantoe: 30, 'Snape grass': 30, 'Vial of water': 3 };
        expect(buyOf(view({ bank: snape }))).toEqual([{ item: 'Vial', count: 26, maxUnitPrice: 3 }]);
        const both = { ...snape, 'Irit leaf': 40, 'Eye of newt': 2 };
        expect(buyOf(view({ bank: both })).map(b => [b.item, b.count])).toEqual([
            ['Vial', 13],
            ['Eye of newt', 13],
        ]);
        // Snape is the richest batch: few Irit leaves are not bought newts for.
        const fewNewt = { ...snape, 'Irit leaf': 12, 'Eye of newt': 2 };
        expect(buyOf(view({ bank: fewNewt })).map(b => [b.item, b.count])).toEqual([['Vial', 26]]);
        // Snape richest with Vials stocked: nothing to buy, the batch is withdrawn.
        const stockedSnape = { ...fewNewt, 'Vial of water': 30 };
        expect(first(view({ inv: kit, bank: stockedSnape }))).toBe('batch-snape');
        // No grass and zero newts banked: the Irit group is the only batch, so its newts are bought.
        const noGrass = { 'Irit leaf': 30, 'Eye of newt': 0, 'Vial of water': 30 };
        expect(first(view({ inv: { Swordfish: 2, Coins: 400 }, bank: noGrass, free: 28 }))).toBe('buy');
        expect(first(view({ inv: { Swordfish: 2, Coins: 400 }, bank: snape, free: 28 }))).toBe('buy');
    });

    test('a batch is 9 leaves, 9 Vials and 9 secondaries: 27 slots', () => {
        for (const g of ['batch-snape', 'batch-newt']) {
            const ph = loop.phases.find(p => p.name === g)!;
            const w = (ph.params as (v: PlanView) => { withdraw: { count: number }[] })(view({})).withdraw;
            expect(w.map(i => i.count).slice(-2)).toEqual([9, 9]);
            expect(w.every(i => i.count === 9)).toBe(true);
        }
    });
});

const trip = (o: Opts) => names(view({ inv: kit, ...o })).includes('grass');
const count = (v: PlanView) => {
    const ph = loop.phases.find(p => p.name === 'grass')!;
    const p = (ph.params as (v: PlanView) => { items: { item: string; count: number }[]; area: object })(v);
    return p.items[0]!.count;
};

describe('herblore-loop: the Snape grass trip', () => {
    const stock = { Avantoe: 10, 'Ranarr weed': 6 };

    test('a gap of 9 or more leaves over the grass banked starts a trip, after the bank, before the druids', () => {
        expect(trip({ bank: stock })).toBe(true);
        expect(trip({ bank: { Avantoe: 10 } })).toBe(true);
        const ns = names(view({ inv: kit, bank: stock }));
        expect(ns.indexOf('grass')).toBeLessThan(ns.indexOf('to-druids'));
    });

    test('grass banked or held counts against the gap, and a gap under 9 is left', () => {
        expect(trip({ bank: { ...stock, 'Snape grass': 8 } })).toBe(false);
        expect(trip({ bank: { Avantoe: 10 }, inv: { ...kit, 'Snape grass': 2 } })).toBe(false);
        expect(trip({ bank: { Avantoe: 8 } })).toBe(false);
        expect(trip({ bank: { Avantoe: 8 }, inv: { ...kit, Avantoe: 3 } })).toBe(true);
    });

    test('Avantoe below Herblore 50 and Ranarr below 38 are not worth grass; other herbs never are', () => {
        expect(trip({ bank: { Avantoe: 30 }, herblore: 49 })).toBe(false);
        expect(trip({ bank: { 'Ranarr weed': 30 }, herblore: 49 })).toBe(true);
        expect(trip({ bank: { 'Ranarr weed': 30 }, herblore: 37 })).toBe(false);
        expect(trip({ bank: { Kwuarm: 30, Tarromin: 30, 'Irit leaf': 30, 'Guam leaf': 30 } })).toBe(false);
    });

    test('it needs the surface, the food, cleaned herbs, and not a trip that just failed', () => {
        expect(trip({ bank: stock, z: 9849 })).toBe(false);
        expect(trip({ bank: stock, inv: { Swordfish: 1 } })).toBe(false);
        expect(trip({ bank: stock, inv: { ...kit, Herb: 3 } })).toBe(false);
        expect(trip({ bank: stock, last: 'grass', lastStatus: 'failed' })).toBe(false);
        expect(trip({ bank: stock, last: 'grass', lastStatus: 'done' })).toBe(true);
    });

    test('it is dropped after GRASS_TRIES failed trips', () => {
        expect(trip({ bank: stock, grassFails: 2 })).toBe(true);
        expect(trip({ bank: stock, grassFails: 3 })).toBe(false);
    });

    test('the pickup asks for the gap, held grass counted, within the free slots', () => {
        expect(count(view({ inv: kit, bank: stock }))).toBe(16);
        expect(count(view({ inv: { ...kit, 'Snape grass': 4 }, bank: { Avantoe: 30 } }))).toBe(4 + 24);
        expect(count(view({ inv: kit, bank: { Avantoe: 60 }, free: 10 }))).toBe(9);
    });

    test('a pack too full for a batch of grass (surplus food from an earlier run) waits for the bank run to clear it', () => {
        expect(trip({ bank: stock, free: 9 })).toBe(false);
        expect(trip({ bank: stock, free: 10 })).toBe(true);
    });

    test('after a trip the grass in the pack is banked before the druids', () => {
        const v = view({ inv: { ...kit, 'Snape grass': 16 }, free: 9, bank: stock, last: 'grass' });
        expect(first(v)).toBe('bank');
    });
});

const withdraws = (name: string, v: PlanView) => {
    const ph = loop.phases.find(p => p.name === name)!;
    const p = (ph.params as (v: PlanView) => { withdraw: { item: string; count: number }[] })(v);
    return p.withdraw.map(w => [w.item, w.count]);
};

/** What a phase's carry makes, in order. */
const uses = (name: string) => loop.phases.find(p => p.name === name)!.carry!.map(r => r.label);

describe('herblore-loop: brewing on the grass trip', () => {
    const bank = { Avantoe: 14, 'Vial of water': 20 };
    const packed = { ...kit, Avantoe: 12, 'Vial of water': 12 };

    test('takes 12 leaves and 12 Vials of water from the bank first, then goes', () => {
        const v = view({ inv: kit, bank, last: 'bank' });
        expect(first(v)).toBe('grass-kit');
        expect(withdraws('grass-kit', v)).toEqual([
            ['Swordfish', 2],
            ['Avantoe', 12],
            ['Ranarr weed', 12],
            ['Vial of water', 12],
        ]);
        const left = { Avantoe: 2, 'Vial of water': 8 };
        const off = view({ inv: packed, bank: left, free: 1, last: 'grass-kit' });
        expect(first(off)).toBe('grass');
        // 14 leaves need grass, and 12 slots empty as the leaves go into the vials.
        expect(count(off)).toBe(12);
    });

    test('once kitted, a pack with no free slot is banked, not sent to a pickup that refuses it', () => {
        const full = view({ inv: packed, bank: { Avantoe: 2 }, free: 0, last: 'bank' });
        expect(names(full)).not.toContain('grass');
        expect(first(full)).toBe('bank');
    });

    test('coming back the bank run finishes the potions, not a brew standing at the spawns or a strip', () => {
        const back = { ...kit, [UNF]: 1, 'Snape grass': 12 };
        const v = view({ inv: back, bank: { Avantoe: 40, 'Vial of water': 2 }, free: 1, last: 'grass' });
        expect(first(v)).toBe('bank');
        const failed = view({ inv: back, bank, free: 1, last: 'grass', lastStatus: 'failed' });
        expect(first(failed)).toBe('bank');
    });

    test('without leaves or vials to take, the grass is gathered alone', () => {
        expect(first(view({ inv: kit, bank: { Avantoe: 14 }, last: 'bank' }))).toBe('grass');
    });

    test('too few vials for the trip are bought first', () => {
        const v = view({ inv: { Swordfish: 2, Coins: 400 }, bank: { Avantoe: 14, 'Vial of water': 2 }, free: 26 });
        expect(first(v)).toBe('buy');
    });

    test('the grass and bank phases carry the two halves of the brew, to-bank the cleaning', () => {
        expect(uses('grass')).toEqual(['ranarr (unf)', 'avantoe (unf)']);
        expect(uses('bank')).toContain('avantoe (unf)');
        expect(uses('bank').length).toBe(4);
        expect(uses('to-bank')).toHaveLength(HERBS.length);
    });
});

describe('herblore-loop: no potion left unfinished', () => {
    test('a batch takes no more leaves and vials than the grass left', () => {
        const v = view({ inv: kit, bank: { Avantoe: 20, 'Snape grass': 6, 'Vial of water': 30 } });
        expect(withdraws('batch-snape', v)).toEqual([
            ['Avantoe', 6],
            ['Ranarr weed', 6],
            ['Vial of water', 6],
            ['Snape grass', 6],
        ]);
    });

    test('unfinished potions banked go into the next batch before the leaves, and want grass as leaves do', () => {
        const bank = { [UNF]: 10, Avantoe: 20, 'Snape grass': 27, ...stocked };
        const v = view({ inv: kit, bank });
        expect(first(v)).toBe('batch-snape');
        expect(withdraws('batch-snape', v)[0]).toEqual([UNF, 9]);
        expect(first(view({ inv: { ...kit, [UNF]: 1, 'Snape grass': 1 } }))).toBe('brew');
        expect(trip({ bank: { [UNF]: 10 } })).toBe(true);
    });

    test("another plan's unfinished potions are found out by a batch that took none of them, and then ignored", () => {
        const counted = (name: string, inventoryDelta: Record<string, number>, o: Opts = {}) =>
            loop.phases.find(p => p.name === name)!.counts!(
                { status: 'done', inventoryDelta } as unknown as TaskResult,
                view({ bank: { [UNF]: 10 }, ...o }),
            );
        // Listed, and none taken, leaves or not.
        expect(counted('batch-snape', { 'Snape grass': 9 })).toEqual(['unf-foreign']);
        expect(counted('batch-snape', { Avantoe: 9 })).toEqual(['unf-foreign']);
        expect(counted('batch-snape', { [UNF]: 9 })).toEqual([]);
        // Potions held at the start are deposited before the withdrawal: the delta alone is 0 or less.
        expect(counted('batch-snape', { [UNF]: -3 }, { inv: { [UNF]: 12 } })).toEqual([]);
        expect(counted('batch-snape', { [UNF]: -12 }, { inv: { [UNF]: 12 } })).toEqual(['unf-foreign']);
        // Nothing listed (a dry batch), and the newt group, say nothing of the banked potions.
        expect(counted('batch-snape', { Avantoe: -3 }, { bank: {}, inv: { Avantoe: 12 } })).toEqual([]);
        expect(counted('batch-newt', { 'Irit leaf': 9 })).toEqual([]);
        expect(trip({ bank: { [UNF]: 10 }, foreignUnf: 1 })).toBe(false);
    });
});

const IDS: Record<string, number> = {
    Swordfish: 373,
    Coins: 995,
    Avantoe: 261,
    'Vial of water': 227,
    'Snape grass': 231,
};
const GUAM_UNF = HERBS.find(h => h.key === 'guam')!.unf;
type Stock = { name: string; count: number; id?: number };

const stockOf = (name: string, n: number, id = IDS[name]): Stock => ({ name, count: n, id });
const packOf = (items: Stock[]) =>
    items.reduce(
        (w, i) => w.inv(i.name, i.count, { id: i.id }),
        world()
            .player({ at: { x: 2947, z: 3367 } })
            .skill('Herblore', 93, 0)
            .loc('Bank booth', 2947, 3368, {
                options: ['Use-quickly'],
            }),
    );
const namesHeld = (s: BotWorldState) =>
    s.inventory.reduce<Record<string, number>>((n, i) => ({ ...n, [i.name]: (n[i.name] ?? 0) + i.count }), {});

/** What the plan would run next on the state `s`, with the bank as `record` holds it. */
function next(s: BotWorldState, record: Map<string, number>, last: string) {
    const v = planView(s, {
        def: loop,
        summaries: new Map(loop.phases.map(p => [p.name, { runs: 1 }])),
        last: { phase: last, status: 'done', reason: '' },
        bank: record,
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
    });
    return { v, phase: loop.phases.find(p => !p.when || p.when(v))! };
}

/** Runs a bank phase of the plan through the bank task; the pack it leaves and the bank it leaves. */
async function runBank(name: string, pack: Stock[], stock: Stock[], record: Map<string, number>) {
    const ph = loop.phases.find(p => p.name === name)!;
    const start = packOf(pack).build();
    const { v } = next(start, record, 'bank');
    const params = typeof ph.params === 'function' ? (ph.params as (v: PlanView) => object)(v) : ph.params;
    const r = await simulate(bankTask, {
        params: params as Record<string, unknown>,
        timeline: packOf(pack).series(1),
        react: bankReact(stock),
    });
    expect(r.result.status).toBe('done');
    const end = r.driver.state();
    const after = new Map(record);
    const [before, held] = [namesHeld(start), namesHeld(end)];
    for (const n of new Set([...Object.keys(before), ...Object.keys(held)]))
        after.set(n, (after.get(n) ?? 0) + (before[n] ?? 0) - (held[n] ?? 0));
    return { end, record: after };
}

/** A pack of `food` Swordfish and the Coins at the bank, after the grass-kit run. */
const kitFrom = async (food: number, unf: Stock[] = [], leaves = 14) => {
    const stock = [...unf, stockOf('Avantoe', leaves), stockOf('Vial of water', 20), stockOf('Swordfish', 50)];
    const record = new Map<string, number>();
    for (const i of stock) record.set(i.name, (record.get(i.name) ?? 0) + i.count);
    const pack = [stockOf('Swordfish', food), stockOf('Coins', 400)];
    expect(next(packOf(pack).build(), record, 'bank').phase.name).toBe('grass-kit');
    return await runBank('grass-kit', pack, stock, record);
};

describe('herblore-loop: a grass trip from a pack with surplus food', () => {
    test.each([2, 3, 5, 8])('%i Swordfish: kit, grass, bank, and no phase again', async food => {
        const { end, record } = await kitFrom(food);
        expect(namesHeld(end)).toEqual({ Swordfish: 2, Coins: 400, Avantoe: 12, 'Vial of water': 12 });
        const kitted = next(end, record, 'grass-kit');
        expect(kitted.phase.name).toBe('grass');
        // The pickup's preflight needs a free slot.
        expect(kitted.v.free).toBe(1);

        // The trip: the leaves are mixed on the way out, the grass goes into them on the way back.
        const back = [
            stockOf('Swordfish', 2),
            stockOf('Coins', 400),
            stockOf(UNF, 12, AVANTOE_UNF),
            stockOf('Snape grass', 12),
        ];
        const returned = next(packOf(back).build(), record, 'grass');
        expect(returned.phase.name).toBe('bank');
        const banked = await runBank('bank', back, [stockOf('Swordfish', 2)], record);
        expect(namesHeld(banked.end)).toEqual({ Swordfish: 2, Coins: 400 });
        expect(['bank', 'grass', 'grass-kit']).not.toContain(next(banked.end, banked.record, 'bank').phase.name);
    });

    test.each([
        { own: 5, vials: 7, leaves: 14 },
        { own: 12, vials: 0, leaves: 14 },
        { own: 5, vials: 4, leaves: 4 },
    ])('$own own unfinished potions banked, $leaves leaves: a Vial per leaf only', async ({ own, vials, leaves }) => {
        const { end, record } = await kitFrom(5, [stockOf(UNF, own, AVANTOE_UNF)], leaves);
        expect(namesHeld(end)['Vial of water'] ?? 0).toBe(vials);
        expect(next(end, record, 'grass-kit').phase.name).toBe('grass');
    });

    test("another plan's unfinished potions banked leave the kit its Vials of water", async () => {
        const { end, record } = await kitFrom(3, [stockOf(UNF, 20, GUAM_UNF)]);
        expect(namesHeld(end)).toEqual({ Swordfish: 2, Coins: 400, Avantoe: 12, 'Vial of water': 12 });
        expect(next(end, record, 'grass-kit').phase.name).toBe('grass');
    });

    test('with too few Vials for a kit, surplus food is stripped on the way to buying them, not taken to the spawns', () => {
        const short = new Map([['Avantoe', 14]]);
        expect(next(packOf([stockOf('Swordfish', 8), stockOf('Coins', 400)]).build(), short, 'bank').phase.name).toBe(
            'strip',
        );
        // Food alone with no room for a trip's grass: the druids eat it, and no phase repeats at the bank.
        const vialed = new Map([...short, ['Vial of water', 20]]);
        expect(next(packOf([stockOf('Swordfish', 20)]).build(), vialed, 'bank').phase.name).toBe('to-druids');
    });
});

describe('herblore-loop: the herb leg', () => {
    test('the druids drop Snape grass (1 in 128), so the fight loots it', () => {
        const fight = loop.phases.find(p => p.name === 'fight')!;
        expect((fight.params as { loot: string[] }).loot).toEqual(['Herb', 'Snape grass']);
    });

    test('below ground it fights, and goes up when the pack is full or the food is gone', () => {
        expect(first(view({ z: 9849, x: 2933, inv: kit }))).toBe('fight');
        expect(first(view({ z: 9849, x: 2933, inv: kit, free: 1 }))).toBe('to-bank');
        expect(first(view({ z: 9849, x: 2933, inv: { Swordfish: 1 } }))).toBe('to-bank');
    });

    test('the food and the Coins kit held do not send the bot to the bank again after it banked', () => {
        expect(names(view({ inv: kit, last: 'bank' }))).toEqual(['to-druids']);
    });

    test('it ends at Herblore 99', () => {
        expect(loop.until!(view({ herblore: 98 }))).toBe(false);
        expect(loop.until!(view({ herblore: 99 }))).toBe(true);
    });
});
