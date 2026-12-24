// The Iron Man route's errands made in passing (shantay-shopping, gnome-errands) and the preps that take from the
// bank first (knife-prep, ew-prep): nothing owned is fetched again, wherever a run starts.
import { describe, expect, test } from 'bun:test';
import type { PlanDef, PlanView } from '../../lib/plan';
import { routeView } from '../../lib/route-view';
import { levelForXp, xpForLevel } from '../../lib/xp';
import ewPrep from '../../plans/ew-prep';
import gnomeErrands from '../../plans/gnome-errands';
import ksPrep from '../../plans/ks-prep';
import knifePrep, { treeKitHeld } from '../../plans/knife-prep';
import shantay from '../../plans/shantay-shopping';
import pick from '../../tasks/pick';
import shop from '../../tasks/shop';
import { shopReact } from '../react';
import { simulate } from '../simulate';
import { world } from '../world';

interface At {
    pack?: Record<string, number>;
    bank?: Record<string, number>;
    smithing?: number;
    /** Smithing XP, for one between two levels. */
    xp?: number;
    ran?: string[];
    at?: { x: number; z: number; level?: number };
}
const view = ({
    pack = {},
    bank = {},
    smithing = 1,
    xp = xpForLevel(smithing),
    ran = [],
    at = { x: 3200, z: 3200 },
}: At): PlanView => {
    let w = world().player({ at }).skill('Smithing', levelForXp(xp), xp);
    // the plans go by name: any id does
    Object.entries(pack).forEach(([name, count], i) => (w = w.inv(name, count, { id: 50_000 + i })));
    const v = routeView(w.build(), new Map(Object.entries({ Coins: 0, ...bank })));
    const count = (name: string) => (ran.includes(name) ? 1 : 0);
    return { ...v, runs: count, timesDone: count, count };
};
const next = (plan: PlanDef, v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const buys = (plan: PlanDef, name: string, v: PlanView) => {
    const { params } = plan.phases.find(p => p.name === name)!;
    const { buy } = (typeof params === 'function' ? params(v) : params) as { buy: { item: string; count: number }[] };
    return Object.fromEntries(buy.map(b => [b.item, b.count]));
};

/** shantay-shopping played by its own `when`s, a Hammer on the shelf from the `hammerAt`-th visit on. */
const played = (bars: number, hammerAt: number) => {
    const bank: Record<string, number> = { Coins: 5_000 };
    const pack: Record<string, number> = {};
    const ran: string[] = [];
    const shelf: Record<string, number> = { 'Shantay pass': 500, Knife: 5, Hammer: 0, 'Bronze bar': bars };
    let xp = 0;
    const now = () => view({ bank, pack, xp, ran });
    while (!shantay.until!(now()) && ran.length < 20) {
        const phase = next(shantay, now());
        if (!phase) return { ran: [...ran, 'none applies'], xp };
        const wanted = phase === 'buy' ? buys(shantay, 'buy', now()) : {};
        ran.push(phase);
        if (phase === 'kit') pack.Coins = 700;
        if (phase === 'forge') {
            xp += pack['Bronze bar']! * 312.5;
            delete pack['Bronze bar'];
        }
        if (phase !== 'buy') continue;
        if (ran.filter(r => r === 'buy').length === hammerAt) shelf.Hammer = 1;
        for (const [item, count] of Object.entries(wanted)) {
            const got = Math.min(count, shelf[item]!);
            shelf[item]! -= got;
            // the passes stack, which the scripted pack does not know
            const to = item === 'Shantay pass' ? bank : pack;
            if (got) to[item] = (to[item] ?? 0) + got;
        }
    }
    return { ran: ran.filter(r => r !== 'mould'), xp };
};
/** ks-prep's mining and smelting from there: the bars it smelts, and the Smithing it ends at. */
const smelted = (start: number) => {
    const pack: Record<string, number> = {};
    let [xp, bars] = [start, 0];
    const at = { x: 2980, z: 3240 };
    for (let i = 0; i < 20 && levelForXp(xp) < 15; i++) {
        const phase = next(ksPrep, view({ pack, xp, at }));
        if (phase === 'mine-tin') pack['Tin ore'] = 9;
        else if (phase === 'mine-copper') pack['Copper ore'] = 9;
        else if (phase === 'smelt-bronze') {
            bars += pack['Tin ore']!;
            xp += pack['Tin ore']! * 155;
            delete pack['Tin ore'];
            delete pack['Copper ore'];
        } else throw new Error(`ks-prep plays ${phase}`);
    }
    return { bars, level: levelForXp(xp) };
};

describe('shantay-shopping', () => {
    test('buys what neither pack nor bank holds, the bars by the XP still short', () => {
        expect(buys(shantay, 'buy', view({}))).toEqual({ 'Shantay pass': 20, Knife: 1, Hammer: 1, 'Bronze bar': 6 });
        const v = view({ bank: { Knife: 1, 'Shantay pass': 5, Hammer: 1 }, smithing: 15 });
        expect(buys(shantay, 'buy', v)).toEqual({ 'Shantay pass': 15 });
    });
    test('forges once the shopping is held, and ends at Smithing 15 with it owned', () => {
        const bank = { 'Shantay pass': 20, Knife: 1 };
        expect(next(shantay, view({ bank, pack: { Hammer: 1, 'Bronze bar': 6 } }))).toBe('forge');
        // a shelf without bars: ks-prep mines them
        expect(shantay.until!(view({ bank, pack: { Hammer: 1 } }))).toBe(true);
        expect(shantay.until!(view({ bank, pack: { Hammer: 1, 'Bronze bar': 2 } }))).toBe(false);
        expect(shantay.until!(view({ bank, pack: {} }))).toBe(false);
        expect(shantay.until!(view({ bank: { ...bank, Hammer: 1 }, smithing: 15 }))).toBe(true);
    });
    test('a restart among the bars does not buy the forged ones again', () => {
        const bank = { 'Shantay pass': 20, Knife: 1 };
        expect(next(shantay, view({ bank, pack: { Hammer: 1, 'Bronze bar': 1 }, smithing: 14 }))).toBe('forge');
    });

    test.each([0, 1, 2, 3, 4, 5, 6, 10])(
        'with %d bars on the shelf it forges those once and ends, and ks-prep makes the rest',
        bars => {
            const forged = Math.min(bars, 6);
            for (const hammerAt of [1, 2]) {
                const { ran, xp } = played(bars, hammerAt);
                expect(ran).toEqual(['kit', ...Array(hammerAt).fill('buy'), ...(bars ? ['forge'] : [])]);
                expect(xp).toBe(forged * 312.5);
            }
            // in rounds of nine: one is enough from two bars on
            const left = forged === 6 ? 0 : forged >= 2 ? 9 : 18;
            expect(smelted(forged * 312.5)).toEqual({ bars: left, level: expect.any(Number) });
            expect(smelted(forged * 312.5).level).toBeGreaterThanOrEqual(15);
        },
    );
});

describe('gnome-errands', () => {
    const FUNCH = { x: 2493, z: 3488, level: 1 };
    const after = (v: At) => view({ at: FUNCH, ran: ['kit'], ...v });
    const groceries = { 'Bucket of milk': 1, 'Chocolate dust': 5, Dwellberries: 1 };
    test('buys the treat and the groceries at Funch, no Knife when one is held', () => {
        expect(buys(gnomeErrands, 'groceries', after({ pack: { Knife: 1 } }))).toEqual({
            Pineapple: 1,
            Vodka: 1,
            'Bucket of milk': 1,
            'Chocolate dust': 5,
            Dwellberries: 1,
        });
        // Funch had no berries: they are not asked for again
        const none = after({ pack: { Knife: 1 }, ran: ['kit', 'groceries'] });
        expect(buys(gnomeErrands, 'groceries', none)).not.toHaveProperty('Dwellberries');
    });
    test('all ten grain are picked before an empty Aemad shelf can stop the errands', async () => {
        const pack = { ...groceries, 'Drunk parrot': 1, Coins: 50 };
        const at = { x: 2648, z: 3347 };
        const v = after({ at, pack });
        expect(next(gnomeErrands, v)).toBe('wheat');
        const wheat = gnomeErrands.phases.find(p => p.name === 'wheat')!;
        const field = world()
            .player({ at })
            .loc('Wheat', 2649, 3347, { options: ['Pick'] });
        const picked = await simulate(pick, {
            params: (typeof wheat.params === 'function' ? wheat.params(v) : wheat.params) as never,
            timeline: field.series(48, (w, i) => w.inv('Grain', Math.min(10, Math.floor(i / 4)), { id: 1947 })),
        });
        expect(picked.result.status).toBe('done');
        expect(picked.result.inventoryDelta.Grain).toBe(10);
        const full = after({ pack: { ...pack, Grain: 10 } });
        expect(next(gnomeErrands, full)).toBe('vial');
        const vial = gnomeErrands.phases.find(p => p.name === 'vial')!;
        const counter = world()
            .player({ at: { x: 2614, z: 3293 } })
            .npc('Aemad', 2614, 3294, { options: ['Trade'] })
            .inv('Coins', 50)
            .inv('Grain', 10, { id: 1947 });
        const r = await simulate(shop, {
            params: vial.params as never,
            timeline: counter.series(1),
            react: shopReact([{ name: 'Vial of water', id: 227, count: 0, buyPrice: 2 }]),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('out-of-stock');
        expect(gnomeErrands.until!(full)).toBe(false);
        expect(gnomeErrands.until!(after({ pack: { ...pack, Grain: 10 }, bank: { 'Vial of water': 1 } }))).toBe(true);
    });
    test('goes no further than what is missing: the parrot in steps, then the grain and the vial', () => {
        const pack = { ...groceries, Knife: 1, Vodka: 1 };
        expect(next(gnomeErrands, after({ pack: { ...pack, Pineapple: 1 } }))).toBe('chunks');
        const cut = { ...pack, 'Pineapple chunks': 1 };
        expect(next(gnomeErrands, after({ pack: cut }))).toBe('pete');
        expect(next(gnomeErrands, after({ pack: cut, ran: ['kit', 'pete'] }))).toBe('pete-b');
        expect(next(gnomeErrands, after({ pack: cut, ran: ['kit', 'pete', 'pete-b'] }))).toBe('alco');
        expect(next(gnomeErrands, after({ pack: { ...groceries, 'Alco-chunks': 1 } }))).toBe('catch');
        const parrot = { ...groceries, 'Drunk parrot': 1 };
        expect(next(gnomeErrands, after({ pack: parrot }))).toBe('wheat-in');
        expect(next(gnomeErrands, after({ pack: { ...parrot, 'Vial of water': 1 } }))).toBe('wheat-in');
        expect(gnomeErrands.until!(after({ bank: { ...parrot, 'Vial of water': 1, Grain: 10 } }))).toBe(true);
    });
});

describe('knife-prep', () => {
    test('looks in the bank before the shop', () => {
        expect(next(knifePrep, view({}))).toBe('fetch');
        expect(next(knifePrep, view({ ran: ['fetch'] }))).toBe('shop-knife');
    });
    test('asks for an axe only when one is banked', () => {
        expect(treeKitHeld(view({ pack: { Knife: 1 }, bank: { 'Steel axe': 1 } }))).toBe(false);
        expect(treeKitHeld(view({ pack: { Knife: 1, 'Steel axe': 1 } }))).toBe(true);
        expect(treeKitHeld(view({ pack: { Knife: 1 } }))).toBe(true);
    });
});

test('ew-prep takes banked tools before the shops', () => {
    expect(next(ewPrep, view({ bank: { Hammer: 1 } }))).toBe('fetch-tools');
    expect(next(ewPrep, view({}))).toBe('shop-hammer');
});
